param(
  [string]$Region = "us-east-2",
  [string]$StackName = "triaje-api-stack",
  # Solo se soporta Nova 2 Lite: el IAM del template concede InvokeModel unicamente sobre ese modelo.
  # Otro modelo exige ampliar el IAM (y revisar src/bedrock.js); por eso la lista es cerrada.
  [ValidateSet("us.amazon.nova-2-lite-v1:0", "amazon.nova-2-lite-v1:0")]
  [string]$BedrockModelId = "us.amazon.nova-2-lite-v1:0"
)

# Crea o actualiza el stack completo del backend (DynamoDB, IAM, Lambda, HTTP API) y el bucket S3
# del codigo. Requisitos: AWS CLI v2 autenticada y Node.js 22.12+ (npm) en el PATH. Ver README.
# Al ACTUALIZAR un stack existente, CloudFormation no vuelve a desplegar el codigo de la Lambda
# (la clave S3 no cambia): despues ejecutar scripts/deploy-lambda.ps1.

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot 'common.ps1')

Write-Output "=== Despliegue de infraestructura Triaje API ==="
Write-Output "Region: $Region"
Write-Output "Stack: $StackName"
Write-Output "Modelo Bedrock: $BedrockModelId"

$accountId = Assert-AwsIdentity -Region $Region

# Verificar si el perfil de inferencia Bedrock esta disponible en la region (solo lectura; no bloquea)
Write-Output "Verificando acceso a Bedrock en $Region..."
$profiles = Invoke-Aws -Arguments @('bedrock', 'list-inference-profiles', '--region', $Region, '--query', "inferenceProfileSummaries[?inferenceProfileId=='$BedrockModelId'].inferenceProfileId", '--output', 'text') -AllowFailure
if ($profiles.ExitCode -ne 0) {
  Write-Warning "No se pudo verificar perfiles de inferencia Bedrock: $($profiles.Error)"
} elseif (-not $profiles.Output -or $profiles.Output -eq 'None') {
  Write-Warning "El perfil de inferencia '$BedrockModelId' no esta listado como disponible en $Region."
  Write-Warning "Verifica en AWS Console > Bedrock que el modelo este disponible."
} else {
  Write-Output "OK: perfil de inferencia Bedrock disponible: $BedrockModelId"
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

$templateFile = Join-Path ([System.IO.Path]::GetTempPath()) "triaje-cf-template-$(Get-Date -Format 'yyyyMMddHHmmss').yaml"
# UTF-8 sin BOM (el template contiene acentos); Out-File -Encoding UTF8 de PowerShell 5.1 escribe BOM.
[System.IO.File]::WriteAllText($templateFile, $template, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "Template creado en: $templateFile"

try {
  # Estado del stack: no existe / actualizable / no recuperable sin borrarlo
  $stackExists = $false
  $describe = Invoke-Aws -Arguments @('cloudformation', 'describe-stacks', '--stack-name', $StackName, '--region', $Region, '--query', 'Stacks[0].StackStatus', '--output', 'text') -AllowFailure
  if ($describe.ExitCode -eq 0 -and $describe.Output) {
    $stackExists = $true
    Write-Output "Stack '$StackName' existe (estado: $($describe.Output))"
    if ($describe.Output -in @('ROLLBACK_COMPLETE', 'ROLLBACK_FAILED', 'DELETE_FAILED')) {
      throw "El stack esta en $($describe.Output) y no se puede actualizar. Eliminarlo con scripts/cleanup-infra.ps1 (borra tambien la tabla) y volver a ejecutar este script."
    }
    if ($describe.Output -like '*_IN_PROGRESS') {
      throw "El stack tiene una operacion en curso ($($describe.Output)). Esperar a que termine."
    }
  } elseif ($describe.ExitCode -ne 0 -and $describe.Error -notmatch 'does not exist') {
    throw "No se pudo consultar el stack '$StackName':`n$($describe.Error)"
  }

  # Primero se sube el codigo Lambda a S3 (el template lo referencia)
  Write-Output "=== Empacando codigo Lambda ==="
  $rootDir = Split-Path -Parent $PSScriptRoot
  $zipPath = New-LambdaPackage -RootDir $rootDir

  # Bucket S3 para codigo Lambda
  $bucketName = "$accountId-lambda-code-$Region"
  Write-Output "Usando bucket S3: $bucketName"
  $head = Invoke-Aws -Arguments @('s3api', 'head-bucket', '--bucket', $bucketName, '--region', $Region) -AllowFailure
  if ($head.ExitCode -eq 0) {
    Write-Output "OK: bucket S3 existe"
  } elseif ($head.Error -match '404|Not Found') {
    Write-Output "Creando bucket S3..."
    $createArgs = @('s3api', 'create-bucket', '--bucket', $bucketName, '--region', $Region)
    # us-east-1 no admite LocationConstraint
    if ($Region -ne 'us-east-1') { $createArgs += @('--create-bucket-configuration', "LocationConstraint=$Region") }
    Invoke-Aws -Arguments $createArgs | Out-Null
  } else {
    throw "No se pudo comprobar el bucket '$bucketName' (puede pertenecer a otra cuenta o faltar permisos):`n$($head.Error)"
  }

  Write-Output "Subiendo codigo Lambda a S3..."
  Invoke-Aws -Arguments @('s3', 'cp', $zipPath, "s3://$bucketName/triaje-api/lambda.zip", '--region', $Region, '--no-progress') | Out-Null

  $stackArgs = @('--stack-name', $StackName, '--template-body', "file://$templateFile",
    '--parameters', "ParameterKey=BedrockModelId,ParameterValue=$BedrockModelId",
    '--capabilities', 'CAPABILITY_IAM', '--region', $Region, '--no-cli-pager')

  if ($stackExists) {
    Write-Output "Actualizando stack existente..."
    $update = Invoke-Aws -Arguments (@('cloudformation', 'update-stack') + $stackArgs) -AllowFailure
    if ($update.ExitCode -ne 0) {
      if ($update.Error -match 'No updates are to be performed') {
        Write-Output "El template no tiene cambios respecto al stack desplegado."
      } else {
        throw "update-stack fallo:`n$($update.Error)"
      }
    } else {
      Write-Output "Esperando actualizacion del stack..."
      $wait = Invoke-Aws -Arguments @('cloudformation', 'wait', 'stack-update-complete', '--stack-name', $StackName, '--region', $Region) -AllowFailure
      if ($wait.ExitCode -ne 0) { throw "La actualizacion del stack no termino bien. Revisar eventos en CloudFormation.`n$($wait.Error)" }
    }
    Write-Output "AVISO: actualizar el stack no redespliega el codigo de la Lambda. Ejecutar: .\scripts\deploy-lambda.ps1 -Region $Region"
  } else {
    Write-Output "Creando nuevo stack..."
    Invoke-Aws -Arguments (@('cloudformation', 'create-stack') + $stackArgs) | Out-Null
    Write-Output "Esperando creacion del stack..."
    $wait = Invoke-Aws -Arguments @('cloudformation', 'wait', 'stack-create-complete', '--stack-name', $StackName, '--region', $Region) -AllowFailure
    if ($wait.ExitCode -ne 0) { throw "La creacion del stack no termino bien (revisar eventos en CloudFormation; si queda en ROLLBACK_COMPLETE, eliminarlo con cleanup-infra.ps1).`n$($wait.Error)" }
  }

  # Obtener outputs
  Write-Output "=== Stack desplegado ==="
  $outputs = (Invoke-Aws -Arguments @('cloudformation', 'describe-stacks', '--stack-name', $StackName, '--region', $Region, '--query', 'Stacks[0].Outputs', '--output', 'json')).Output | ConvertFrom-Json
  foreach ($output in $outputs) {
    Write-Output "$($output.Description): $($output.Value)"
  }
  $apiEndpoint = $outputs | Where-Object { $_.OutputKey -eq 'ApiEndpoint' } | Select-Object -ExpandProperty Value
} finally {
  Remove-Item -LiteralPath $templateFile -Force -ErrorAction SilentlyContinue
}

Write-Output ""
Write-Output "=== Proximos pasos ==="
Write-Output "1. Verificar en AWS Console > Bedrock que el modelo '$BedrockModelId' esta disponible"
Write-Output "2. Probar la API con:"
Write-Output "   curl -X GET ${apiEndpoint}health"
Write-Output "3. Construir el frontend: VITE_API_MODE=real y VITE_API_BASE_URL=$apiEndpoint (npm run build en frontend/)"