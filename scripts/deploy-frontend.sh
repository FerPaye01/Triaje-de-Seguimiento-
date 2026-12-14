#!/usr/bin/env bash
# deploy-frontend.sh — Compila el frontend apuntando a la API desplegada y lo publica como
# sitio web estatico en S3. Pensado para AWS CloudShell (bash + aws + node).
#
# Requisito: haber desplegado antes el backend con scripts/deploy-infra.ps1
# (el stack de CloudFormation debe existir y tener la salida ApiEndpoint).
#
# Uso:   bash scripts/deploy-frontend.sh            # region por defecto us-east-2
#        bash scripts/deploy-frontend.sh us-east-2
#
# Costo: S3 cobra por GB guardado (~1 MB aqui) y por peticiones; para una demo son centavos.
# Borrar: aws s3 rb s3://<bucket> --force
set -euo pipefail

REGION="${1:-us-east-2}"
STACK_NAME="${STACK_NAME:-triaje-api-stack}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRONTEND_DIR="$ROOT_DIR/frontend"

echo "== 1/5 Leyendo la URL de la API del stack '$STACK_NAME' ($REGION) =="
API_URL="$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='ApiEndpoint'].OutputValue" --output text 2>/dev/null || true)"
if [ -z "$API_URL" ] || [ "$API_URL" = "None" ]; then
  echo "ERROR: no se encontro ApiEndpoint. Despliega primero el backend:" >&2
  echo "  pwsh -Command '\$env:TEMP=\"/tmp\"; ./scripts/deploy-infra.ps1 -Region $REGION'" >&2
  exit 1
fi
API_URL="${API_URL%/}"
echo "API: $API_URL"

echo "== 2/5 Comprobando que la API responde =="
if ! curl -fsS --max-time 15 "$API_URL/health" >/dev/null; then
  echo "AVISO: $API_URL/health no respondio OK. Se continua, pero revisa el backend." >&2
fi

echo "== 3/5 Compilando el frontend en modo real =="
cd "$FRONTEND_DIR"
npm ci --no-audit --no-fund
VITE_API_MODE=real VITE_API_BASE_URL="$API_URL" npm run build

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
BUCKET="triaje-frontend-${ACCOUNT_ID}-${REGION}"

echo "== 4/5 Preparando el bucket S3 '$BUCKET' =="
if ! aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
  aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" \
    --create-bucket-configuration LocationConstraint="$REGION" >/dev/null
  echo "Bucket creado."
fi

# Lectura publica SOLO de este bucket (sitio estatico). Se siguen bloqueando ACLs publicas.
aws s3api put-public-access-block --bucket "$BUCKET" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false

aws s3api put-bucket-policy --bucket "$BUCKET" --policy "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{
    \"Sid\": \"PublicReadStaticSite\",
    \"Effect\": \"Allow\",
    \"Principal\": \"*\",
    \"Action\": \"s3:GetObject\",
    \"Resource\": \"arn:aws:s3:::${BUCKET}/*\"
  }]
}"

aws s3 website "s3://$BUCKET" --index-document index.html --error-document index.html

echo "== 5/5 Subiendo archivos =="
# Assets con hash: cache largo. index.html: sin cache, para que cada despliegue se vea al instante.
aws s3 sync dist "s3://$BUCKET" --delete --region "$REGION" --exclude index.html \
  --cache-control "public,max-age=31536000,immutable"
aws s3 cp dist/index.html "s3://$BUCKET/index.html" --region "$REGION" \
  --cache-control "no-cache" --content-type "text/html; charset=utf-8"

SITE_URL="http://${BUCKET}.s3-website.${REGION}.amazonaws.com"
echo
echo "============================================================"
echo " Frontend publicado:  $SITE_URL"
echo " API usada:           $API_URL"
echo "============================================================"
