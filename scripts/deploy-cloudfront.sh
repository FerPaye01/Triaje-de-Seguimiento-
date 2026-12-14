#!/usr/bin/env bash
# deploy-cloudfront.sh — Pone CloudFront delante del sitio S3 del frontend.
#   - Comprime JS/CSS/HTML (gzip/brotli): el bundle baja de ~450 KB a ~140 KB.
#   - Cachea en ubicaciones cercanas al usuario (p.ej. Lima) en lugar de servir desde Ohio.
#   - Sirve por HTTPS (desaparece el aviso "No seguro").
#
# Requisito: haber corrido antes scripts/deploy-frontend.sh (crea el bucket-sitio S3).
# Idempotente: si ya existe la distribucion (identificada por su comentario), no crea otra.
#
# Uso:   bash scripts/deploy-cloudfront.sh            # region por defecto us-east-2
#
# Costo: CloudFront incluye 1 TB/mes de transferencia y 10 M de peticiones gratis siempre.
# Borrar: deshabilitar la distribucion en la consola y luego eliminarla.
set -euo pipefail

REGION="${1:-us-east-2}"
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
BUCKET="triaje-frontend-${ACCOUNT_ID}-${REGION}"
ORIGIN_DOMAIN="${BUCKET}.s3-website.${REGION}.amazonaws.com"
COMMENT="triaje-frontend"

# Politicas administradas por AWS (IDs fijos y publicos)
CACHE_POLICY_ID="658327ea-f89d-4fab-a63d-7e88639e58f6"   # Managed-CachingOptimized (incluye compresion)

aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null \
  || { echo "ERROR: no existe el bucket $BUCKET. Corre antes: bash scripts/deploy-frontend.sh" >&2; exit 1; }

EXISTING_ID="$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Comment=='${COMMENT}'].Id | [0]" --output text 2>/dev/null || true)"

if [ -n "$EXISTING_ID" ] && [ "$EXISTING_ID" != "None" ]; then
  DIST_ID="$EXISTING_ID"
  echo "Ya existe la distribucion $DIST_ID. Invalidando cache para publicar la ultima version..."
  aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/*" >/dev/null
else
  echo "Creando distribucion CloudFront para $ORIGIN_DOMAIN ..."
  CONFIG_FILE="$(mktemp)"
  trap 'rm -f "$CONFIG_FILE"' EXIT
  cat > "$CONFIG_FILE" <<JSON
{
  "CallerReference": "triaje-frontend-$(date +%s)",
  "Comment": "${COMMENT}",
  "Enabled": true,
  "DefaultRootObject": "index.html",
  "PriceClass": "PriceClass_All",
  "HttpVersion": "http2and3",
  "Origins": {
    "Quantity": 1,
    "Items": [{
      "Id": "s3-website",
      "DomainName": "${ORIGIN_DOMAIN}",
      "CustomOriginConfig": {
        "HTTPPort": 80,
        "HTTPSPort": 443,
        "OriginProtocolPolicy": "http-only"
      }
    }]
  },
  "DefaultCacheBehavior": {
    "TargetOriginId": "s3-website",
    "ViewerProtocolPolicy": "redirect-to-https",
    "AllowedMethods": { "Quantity": 2, "Items": ["GET", "HEAD"] },
    "Compress": true,
    "CachePolicyId": "${CACHE_POLICY_ID}"
  }
}
JSON
  DIST_ID="$(aws cloudfront create-distribution --distribution-config "file://$CONFIG_FILE" \
    --query "Distribution.Id" --output text)"
  echo "Distribucion creada: $DIST_ID"
fi

DOMAIN="$(aws cloudfront get-distribution --id "$DIST_ID" --query "Distribution.DomainName" --output text)"
STATUS="$(aws cloudfront get-distribution --id "$DIST_ID" --query "Distribution.Status" --output text)"

echo
echo "============================================================"
echo " CloudFront:  https://${DOMAIN}"
echo " Estado:      ${STATUS}  (InProgress -> Deployed tarda ~5-15 min)"
echo " Ver estado:  aws cloudfront get-distribution --id ${DIST_ID} --query Distribution.Status --output text"
echo "============================================================"
