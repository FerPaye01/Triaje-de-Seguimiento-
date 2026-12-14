#!/usr/bin/env bash
# deploy-backend.sh — Despliega el backend (DynamoDB + IAM + Lambda + HTTP API) desde Linux /
# AWS CloudShell. Equivalente en bash de scripts/deploy-infra.ps1, que esta escrito para Windows
# (en Linux falla: ruta con "\" para la plantilla y no detecta que el bucket S3 no existe).
#
# Usa EXACTAMENTE la misma plantilla de CloudFormation: la extrae en tiempo de ejecucion del
# here-string de deploy-infra.ps1, para que no haya dos copias que mantener.
#
# Uso:   bash scripts/deploy-backend.sh               # us-east-2, Nova 2 Lite
#        bash scripts/deploy-backend.sh us-east-2
#
# Crea o actualiza el stack 'triaje-api-stack'. Para borrar todo:
#   aws cloudformation delete-stack --stack-name triaje-api-stack --region us-east-2
set -euo pipefail

REGION="${1:-us-east-2}"
STACK_NAME="${STACK_NAME:-triaje-api-stack}"
BEDROCK_MODEL_ID="${BEDROCK_MODEL_ID:-us.amazon.nova-2-lite-v1:0}"
LAMBDA_NAME="triage-api"
S3_KEY="triaje-api/lambda.zip"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

fail() { echo "ERROR: $*" >&2; exit 1; }

echo "=== Despliegue backend Triaje API ==="
echo "Region: $REGION | Stack: $STACK_NAME | Modelo: $BEDROCK_MODEL_ID"

echo "== 1/6 Verificando credenciales y Bedrock =="
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)" || fail "AWS CLI sin credenciales"
echo "Cuenta: $ACCOUNT_ID"
PROFILE_STATUS="$(aws bedrock list-inference-profiles --region "$REGION" \
  --query "inferenceProfileSummaries[?inferenceProfileId=='$BEDROCK_MODEL_ID'].status" --output text 2>/dev/null || true)"
if [ "$PROFILE_STATUS" = "ACTIVE" ]; then
  echo "OK perfil de inferencia $BEDROCK_MODEL_ID ACTIVE"
else
  echo "AVISO: '$BEDROCK_MODEL_ID' no aparece ACTIVE en $REGION. El triaje respondera 502 AI_ERROR." >&2
fi

echo "== 2/6 Extrayendo plantilla CloudFormation de deploy-infra.ps1 =="
TEMPLATE_FILE="$WORK_DIR/template.yaml"
awk "/^\\\$template = @'\$/{f=1;next} /^'@\$/{f=0} f" "$ROOT_DIR/scripts/deploy-infra.ps1" | tr -d '\r' > "$TEMPLATE_FILE"
[ -s "$TEMPLATE_FILE" ] || fail "no se pudo extraer la plantilla de scripts/deploy-infra.ps1"
aws cloudformation validate-template --template-body "file://$TEMPLATE_FILE" --region "$REGION" >/dev/null \
  || fail "la plantilla no es valida"
echo "OK plantilla valida ($(wc -l < "$TEMPLATE_FILE") lineas)"

echo "== 3/6 Empaquetando Lambda (solo dependencias de produccion) =="
PKG_DIR="$WORK_DIR/package"
mkdir -p "$PKG_DIR"
cp -r "$ROOT_DIR/src" "$PKG_DIR/src"
cp "$ROOT_DIR/package.json" "$ROOT_DIR/package-lock.json" "$PKG_DIR/"
(cd "$PKG_DIR" && npm ci --omit=dev --no-audit --no-fund --silent)
ZIP_FILE="$WORK_DIR/lambda.zip"
(cd "$PKG_DIR" && zip -qr "$ZIP_FILE" src package.json node_modules)
echo "OK paquete: $(du -h "$ZIP_FILE" | cut -f1)"

echo "== 4/6 Bucket S3 para el codigo =="
BUCKET="${ACCOUNT_ID}-lambda-code-${REGION}"
if aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
  echo "OK bucket existe: $BUCKET"
else
  echo "Creando bucket $BUCKET ..."
  if [ "$REGION" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" >/dev/null
  else
    aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" \
      --create-bucket-configuration LocationConstraint="$REGION" >/dev/null
  fi
  aws s3api put-public-access-block --bucket "$BUCKET" \
    --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  echo "OK bucket creado (privado)"
fi
aws s3 cp "$ZIP_FILE" "s3://$BUCKET/$S3_KEY" --region "$REGION" --only-show-errors
echo "OK codigo subido a s3://$BUCKET/$S3_KEY"

echo "== 5/6 Creando/actualizando stack (3-5 min la primera vez) =="
STACK_STATUS="$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].StackStatus" --output text 2>/dev/null || echo "NONE")"
if [ "$STACK_STATUS" = "ROLLBACK_COMPLETE" ]; then
  echo "El stack quedo en ROLLBACK_COMPLETE de un intento anterior; se borra para reintentar..."
  aws cloudformation delete-stack --stack-name "$STACK_NAME" --region "$REGION"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME" --region "$REGION"
  STACK_STATUS="NONE"
fi

if ! aws cloudformation deploy \
    --stack-name "$STACK_NAME" \
    --template-file "$TEMPLATE_FILE" \
    --parameter-overrides "BedrockModelId=$BEDROCK_MODEL_ID" \
    --capabilities CAPABILITY_IAM \
    --region "$REGION" \
    --no-fail-on-empty-changeset; then
  echo "--- Ultimos eventos con fallo del stack ---" >&2
  aws cloudformation describe-stack-events --stack-name "$STACK_NAME" --region "$REGION" \
    --query "StackEvents[?contains(ResourceStatus,'FAILED')].[LogicalResourceId,ResourceStatusReason]" \
    --output table 2>/dev/null | head -30 >&2 || true
  fail "el despliegue del stack fallo (ver eventos arriba)"
fi

# Si el stack ya existia, CloudFormation no detecta cambios en el zip (misma S3Key):
# se fuerza la actualizacion del codigo de la Lambda.
if [ "$STACK_STATUS" != "NONE" ]; then
  echo "Actualizando codigo de la Lambda $LAMBDA_NAME ..."
  aws lambda update-function-code --function-name "$LAMBDA_NAME" --s3-bucket "$BUCKET" \
    --s3-key "$S3_KEY" --region "$REGION" >/dev/null
  aws lambda wait function-updated --function-name "$LAMBDA_NAME" --region "$REGION"
fi

echo "== 6/6 Probando la API =="
API_URL="$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='ApiEndpoint'].OutputValue" --output text)"
API_URL="${API_URL%/}"
HEALTH="$(curl -sS --max-time 20 "$API_URL/health" || true)"
echo "GET $API_URL/health -> $HEALTH"

echo
echo "============================================================"
echo " Backend desplegado"
echo " ApiEndpoint: $API_URL"
echo " Siguiente:   bash scripts/deploy-frontend.sh $REGION"
echo "============================================================"
