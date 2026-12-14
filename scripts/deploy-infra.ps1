param(
  [string]$Region = "us-east-2",
  [string]$StackName = "triaje-api-stack",
  # Solo se soporta Nova 2 Lite: el IAM del template concede InvokeModel unicamente sobre ese modelo.
  # Otro modelo exige ampliar el IAM (y revisar src/bedrock.js); por eso la lista es cerrada.
  [ValidateSet("us.amazon.nova-2-lite-v1:0", "amazon.nova-2-lite-v1:0")]
  [string]$BedrockModelId = "us.amazon.nova-2-lite-v1:0"
)

$ErrorActionPreference = "Stop"
$env:Path += ";C:\Users\Jagt\AppData\Local\Programs\Amazon\AWSCLIV2"

Write-Output "=== Despliegue de infraestructura Triaje API ==="
Write-Output "Region: $Region"
Write-Output "Stack: $StackName"
Write-Output "Modelo Bedrock: $BedrockModelId"

# Verificar que AWS CLI está configurado
try {
  aws sts get-caller-identity --region $Region --no-cli-pager | Out-Null
} catch {
  Write-Error "AWS CLI no está autenticado o configurado. Ejecuta 'aws configure' primero."
  exit 1
}

# Verificar si el perfil de inferencia Bedrock está disponible en la región
Write-Output "Verificando acceso a Bedrock en $Region..."
try {
  $models = aws bedrock list-inference-profiles --region $Region --query "inferenceProfileSummaries[?inferenceProfileId=='$BedrockModelId'].inferenceProfileId" --output text 2>$null
  if (-not $models) {
    Write-Warning "El perfil de inferencia '$BedrockModelId' no está listado como disponible en $Region."
    Write-Warning "Verifica en AWS Console > Bedrock que el modelo esté disponible."
    Write-Warning "Puedes cambiar el parámetro -BedrockModelId a uno disponible."
  } else {
    Write-Output "✓ Perfil de inferencia Bedrock disponible: $BedrockModelId"
  }
} catch {
  Write-Warning "No se pudo verificar perfiles de inferencia Bedrock: $($_.Exception.Message)"
}

# Crear CloudFormation template (here-string literal para evitar expansión de variables de PowerShell)
$template = @'
AWSTemplateFormatVersion: '2010-09-09'
Description: 'Infraestructura para Triaje y Analítica Operativa - Lambda monolito'

Parameters:
  BedrockModelId:
    Type: String
    Default: 'us.amazon.nova-2-lite-v1:0'
    AllowedValues:
      - 'us.amazon.nova-2-lite-v1:0'
      - 'amazon.nova-2-lite-v1:0'
    ConstraintDescription: 'Solo Nova 2 Lite; el IAM de este template solo permite ese modelo.'
    Description: ID del modelo o perfil de inferencia Bedrock a usar

Resources:
  # Tabla DynamoDB
  TriageTable:
    Type: AWS::DynamoDB::Table
    Properties:
      TableName: triage_app
      BillingMode: PAY_PER_REQUEST
      AttributeDefinitions:
        - AttributeName: PK
          AttributeType: S
        - AttributeName: SK
          AttributeType: S
      KeySchema:
        - AttributeName: PK
          KeyType: HASH
        - AttributeName: SK
          KeyType: RANGE
      TimeToLiveSpecification:
        AttributeName: ttl
        Enabled: false

  # Rol de ejecución para Lambda
  LambdaExecutionRole:
    Type: AWS::IAM::Role
    Properties:
      AssumeRolePolicyDocument:
        Version: '2012-10-17'
        Statement:
          - Effect: Allow
            Principal:
              Service: lambda.amazonaws.com
            Action: sts:AssumeRole
      Policies:
        - PolicyName: LambdaExecutionPolicy
          PolicyDocument:
            Version: '2012-10-17'
            Statement:
              - Effect: Allow
                Action:
                  - logs:CreateLogGroup
                  - logs:CreateLogStream
                  - logs:PutLogEvents
                Resource: '*'
              - Effect: Allow
                Action:
                  - dynamodb:PutItem
                  - dynamodb:GetItem
                  - dynamodb:Query
                  - dynamodb:UpdateItem
                  # TransactWriteItems exige permiso por cada accion que contiene; el foco usa
                  # ConditionCheck (lo verifica tests/deployInfraConsistency.test.js).
                  - dynamodb:ConditionCheckItem
                Resource: !Sub 'arn:aws:dynamodb:${AWS::Region}:${AWS::AccountId}:table/triage_app'
              - Effect: Allow
                Action:
                  - bedrock:InvokeModel
                Resource:
                  - !Sub 'arn:aws:bedrock:${AWS::Region}:${AWS::AccountId}:inference-profile/${BedrockModelId}'
                  # Modelo base sin prefijo geografico; region comodin porque el perfil 'us.' enruta entre regiones.
                  # Debe coincidir con los AllowedValues de BedrockModelId (lo verifica tests/deployInfraConsistency.test.js).
                  - 'arn:aws:bedrock:*::foundation-model/amazon.nova-2-lite-v1:0'

  # Función Lambda
  TriageLambda:
    Type: AWS::Lambda::Function
    DependsOn: LambdaExecutionRole
    Properties:
      FunctionName: triage-api
      Description: 'Monolito ligero para Triaje y Analítica Operativa'
      Runtime: nodejs22.x
      Handler: src/handler.handler
      MemorySize: 512
      Timeout: 30
      Role: !GetAtt LambdaExecutionRole.Arn
      Environment:
        Variables:
          TABLE_NAME: triage_app
          BEDROCK_MODEL_ID: !Ref BedrockModelId
          STALLED_THRESHOLD_MINUTES: '20'
          DISPLAY_TIMEZONE: 'America/Bogota'
          DEMO_USER_ID: 'demo-user-001'
      Code:
        S3Bucket: !Sub '${AWS::AccountId}-lambda-code-${AWS::Region}'
        S3Key: triaje-api/lambda.zip

  # API Gateway HTTP API
  HttpApi:
    Type: AWS::ApiGatewayV2::Api
    Properties:
      Name: triaje-api
      ProtocolType: HTTP
      CorsConfiguration:
        AllowOrigins: ['*']
        AllowMethods: ['GET', 'POST', 'PATCH', 'OPTIONS']
        AllowHeaders: ['Content-Type', 'x-session-id', 'Idempotency-Key']
        ExposeHeaders: ['Idempotent-Replayed']
        MaxAge: 3600

  # Integración Lambda
  LambdaIntegration:
    Type: AWS::ApiGatewayV2::Integration
    Properties:
      ApiId: !Ref HttpApi
      IntegrationType: AWS_PROXY
      IntegrationUri: !Sub 'arn:aws:apigateway:${AWS::Region}:lambda:path/2015-03-31/functions/${TriageLambda.Arn}/invocations'
      PayloadFormatVersion: '2.0'

  # Rutas
  CasesRoute:
    Type: AWS::ApiGatewayV2::Route
    Properties:
      ApiId: !Ref HttpApi
      RouteKey: 'POST /cases'
      Target: !Sub 'integrations/${LambdaIntegration}'

  CasesListRoute:
    Type: AWS::ApiGatewayV2::Route
    Properties:
      ApiId: !Ref HttpApi
      RouteKey: 'GET /cases'
      Target: !Sub 'integrations/${LambdaIntegration}'

  CasesDetailRoute:
    Type: AWS::ApiGatewayV2::Route
    Properties:
      ApiId: !Ref HttpApi
      RouteKey: 'GET /cases/{caseId}'
      Target: !Sub 'integrations/${LambdaIntegration}'

  CasesUpdateRoute:
    Type: AWS::ApiGatewayV2::Route
    Properties:
      ApiId: !Ref HttpApi
      RouteKey: 'PATCH /cases/{caseId}'
      Target: !Sub 'integrations/${LambdaIntegration}'

  TriageRoute:
    Type: AWS::ApiGatewayV2::Route
    Properties:
      ApiId: !Ref HttpApi
      RouteKey: 'POST /cases/{caseId}/triage'
      Target: !Sub 'integrations/${LambdaIntegration}'

  # POST /events se retiro (los clientes ya no escriben eventos). Unico registro de foco:
  FocusRoute:
    Type: AWS::ApiGatewayV2::Route
    Properties:
      ApiId: !Ref HttpApi
      RouteKey: 'POST /cases/{caseId}/focus'
      Target: !Sub 'integrations/${LambdaIntegration}'

  AnalyticsRoute:
    Type: AWS::ApiGatewayV2::Route
    Properties:
      ApiId: !Ref HttpApi
      RouteKey: 'GET /analytics'
      Target: !Sub 'integrations/${LambdaIntegration}'

  RecommendationsRoute:
    Type: AWS::ApiGatewayV2::Route
    Properties:
      ApiId: !Ref HttpApi
      RouteKey: 'POST /recommendations'
      Target: !Sub 'integrations/${LambdaIntegration}'

  HealthRoute:
    Type: AWS::ApiGatewayV2::Route
    Properties:
      ApiId: !Ref HttpApi
      RouteKey: 'GET /health'
      Target: !Sub 'integrations/${LambdaIntegration}'

  # Stage
  ApiStage:
    Type: AWS::ApiGatewayV2::Stage
    Properties:
      ApiId: !Ref HttpApi
      StageName: '$default'
      AutoDeploy: true
      DefaultRouteSettings:
        ThrottlingBurstLimit: 10
        ThrottlingRateLimit: 5

  # Permiso para que API Gateway invoque Lambda
  LambdaPermission:
    Type: AWS::Lambda::Permission
    Properties:
      FunctionName: !Ref TriageLambda
      Action: lambda:InvokeFunction
      Principal: apigateway.amazonaws.com
      SourceArn: !Sub 'arn:aws:execute-api:${AWS::Region}:${AWS::AccountId}:${HttpApi}/*/*'

Outputs:
  ApiEndpoint:
    Description: 'Endpoint de la API'
    Value: !Sub 'https://${HttpApi}.execute-api.${AWS::Region}.amazonaws.com/'
  LambdaFunctionArn:
    Description: 'ARN de la función Lambda'
    Value: !GetAtt TriageLambda.Arn
  DynamoDBTableName:
    Description: 'Nombre de la tabla DynamoDB'
    Value: !Ref TriageTable
'@

$templateFile = "$env:TEMP\triaje-cf-template-$(Get-Date -Format 'yyyyMMddHHmmss').yaml"
$template | Out-File -FilePath $templateFile -Encoding UTF8

Write-Output "Template creado en: $templateFile"

# Verificar si el stack existe
$stackExists = $false
try {
  $stackInfo = aws cloudformation describe-stacks --stack-name $StackName --region $Region --query "Stacks[0].StackStatus" --output text 2>$null
  if ($stackInfo) {
    $stackExists = $true
    Write-Output "Stack '$StackName' existe (estado: $stackInfo)"
  }
} catch {
  # Stack no existe
}

# Primero necesitamos subir el código Lambda a S3
Write-Output "=== Empacando código Lambda ==="

$rootDir = Split-Path -Parent $PSScriptRoot
$distDir = Join-Path $rootDir "dist"
$stageDir = Join-Path $distDir "package"
$zipPath = Join-Path $distDir "lambda.zip"

if (Test-Path $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force }
if (Test-Path $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

# Copiar archivos
Copy-Item -Path (Join-Path $rootDir "src") -Destination (Join-Path $stageDir "src") -Recurse
Copy-Item -Path (Join-Path $rootDir "package.json") -Destination (Join-Path $stageDir "package.json")
Copy-Item -Path (Join-Path $rootDir "node_modules") -Destination (Join-Path $stageDir "node_modules") -Recurse

# Crear zip
Compress-Archive -Path (Join-Path $stageDir "*") -DestinationPath $zipPath -CompressionLevel Optimal
$zipSize = [math]::Round((Get-Item $zipPath).Length / 1MB, 2)
Write-Output "✓ Paquete Lambda creado: $zipPath ($zipSize MB)"

# Bucket S3 para código Lambda
$bucketName = "$((aws sts get-caller-identity --query Account --output text).Trim())-lambda-code-$Region"
Write-Output "Usando bucket S3: $bucketName"

# Verificar/Crear bucket
try {
  aws s3api head-bucket --bucket $bucketName --region $Region 2>$null
  Write-Output "✓ Bucket S3 existe"
} catch {
  Write-Output "Creando bucket S3..."
  aws s3api create-bucket --bucket $bucketName --region $Region --create-bucket-configuration LocationConstraint=$Region
}

# Subir código
Write-Output "Subiendo código Lambda a S3..."
aws s3 cp $zipPath "s3://$bucketName/triaje-api/lambda.zip" --region $Region

if ($stackExists) {
  Write-Output "Actualizando stack existente..."
  aws cloudformation update-stack `
    --stack-name $StackName `
    --template-body file://$templateFile `
    --parameters ParameterKey=BedrockModelId,ParameterValue=$BedrockModelId `
    --capabilities CAPABILITY_IAM `
    --region $Region `
    --no-cli-pager
  
  Write-Output "Esperando actualización del stack..."
  aws cloudformation wait stack-update-complete --stack-name $StackName --region $Region
} else {
  Write-Output "Creando nuevo stack..."
  aws cloudformation create-stack `
    --stack-name $StackName `
    --template-body file://$templateFile `
    --parameters ParameterKey=BedrockModelId,ParameterValue=$BedrockModelId `
    --capabilities CAPABILITY_IAM `
    --region $Region `
    --no-cli-pager
  
  Write-Output "Esperando creación del stack..."
  aws cloudformation wait stack-create-complete --stack-name $StackName --region $Region
}

# Obtener outputs
Write-Output "=== Stack desplegado exitosamente ==="
$outputs = aws cloudformation describe-stacks --stack-name $StackName --region $Region --query "Stacks[0].Outputs" --output json | ConvertFrom-Json

foreach ($output in $outputs) {
  Write-Output "$($output.Description): $($output.Value)"
}

# Limpiar
Remove-Item -Path $templateFile -Force

Write-Output ""
Write-Output "=== Próximos pasos ==="
Write-Output "1. Verificar en AWS Console > Bedrock que el modelo '$BedrockModelId' está disponible"
Write-Output "2. Probar la API con:"
Write-Output "   curl -X GET $($outputs | Where-Object {$_.OutputKey -eq 'ApiEndpoint'} | Select-Object -ExpandProperty Value)health"
Write-Output "3. Documentar el endpoint para el frontend"