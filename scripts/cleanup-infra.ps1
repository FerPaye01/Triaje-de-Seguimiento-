param(
  [string]$Region = "us-east-2",
  [string]$StackName = "triaje-api-stack"
)

$ErrorActionPreference = "Stop"
$env:Path += ";C:\Users\Jagt\AppData\Local\Programs\Amazon\AWSCLIV2"

Write-Output "=== Limpieza de infraestructura Triaje API ==="
Write-Output "Region: $Region"
Write-Output "Stack: $StackName"

# Verificar que AWS CLI está configurado
try {
  aws sts get-caller-identity --region $Region --no-cli-pager | Out-Null
} catch {
  Write-Error "AWS CLI no está autenticado o configurado."
  exit 1
}

# Obtener outputs del stack antes de eliminar
try {
  $outputs = aws cloudformation describe-stacks --stack-name $StackName --region $Region --query "Stacks[0].Outputs" --output json 2>$null | ConvertFrom-Json
} catch {
  Write-Output "Stack no encontrado o sin outputs."
  $outputs = @()
}

# Vaciar bucket S3 si existe
if ($outputs) {
  $apiEndpoint = $outputs | Where-Object {$_.OutputKey -eq 'ApiEndpoint'} | Select-Object -ExpandProperty Value
  $lambdaArn = $outputs | Where-Object {$_.OutputKey -eq 'LambdaFunctionArn'} | Select-Object -ExpandProperty Value
  $tableName = $outputs | Where-Object {$_.OutputKey -eq 'DynamoDBTableName'} | Select-Object -ExpandProperty Value
  
  Write-Output "Recursos identificados:"
  Write-Output "- API Endpoint: $apiEndpoint"
  Write-Output "- Lambda ARN: $lambdaArn"
  Write-Output "- DynamoDB Table: $tableName"
}

# Extraer nombre de bucket de código Lambda
try {
  $accountId = (aws sts get-caller-identity --query Account --output text).Trim()
  $bucketName = "$accountId-lambda-code-$Region"
  
  Write-Output "Verificando bucket S3: $bucketName"
  
  # Vaciar bucket
  try {
    $objects = aws s3api list-objects-v2 --bucket $bucketName --query "Contents[].Key" --output text 2>$null
    if ($objects) {
      Write-Output "Eliminando objetos del bucket S3..."
      aws s3 rm "s3://$bucketName" --recursive --region $Region
    }
    
    # Eliminar bucket
    Write-Output "Eliminando bucket S3..."
    aws s3api delete-bucket --bucket $bucketName --region $Region
    Write-Output "✓ Bucket S3 eliminado"
  } catch {
    Write-Warning "No se pudo eliminar bucket S3: $($_.Exception.Message)"
  }
} catch {
  Write-Output "No se pudo determinar bucket S3"
}

# Eliminar stack de CloudFormation
Write-Output "Eliminando stack de CloudFormation..."
try {
  aws cloudformation delete-stack --stack-name $StackName --region $Region --no-cli-pager
  Write-Output "Esperando eliminación del stack..."
  aws cloudformation wait stack-delete-complete --stack-name $StackName --region $Region
  Write-Output "✓ Stack eliminado exitosamente"
} catch {
  Write-Warning "Error eliminando stack: $($_.Exception.Message)"
  Write-Output "Intenta eliminar manualmente desde AWS Console si es necesario."
}

Write-Output ""
Write-Output "=== Verificación manual recomendada ==="
Write-Output "1. AWS Console > CloudFormation: Verificar que el stack '$StackName' no existe"
Write-Output "2. AWS Console > Lambda: Verificar que la función 'triage-api' no existe"
Write-Output "3. AWS Console > DynamoDB: Verificar que la tabla 'triage_app' no existe"
Write-Output "4. AWS Console > API Gateway: Verificar que la API 'triaje-api' no existe"
Write-Output "5. AWS Console > IAM: Verificar que el rol 'triaje-api-stack-LambdaExecutionRole-*' no existe"