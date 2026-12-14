const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Prueba estatica: lee deploy-infra.ps1 y .env.example como texto. No ejecuta PowerShell ni AWS.
const script = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'deploy-infra.ps1'), 'utf8');
const envExample = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');

const psAllowed = (script.match(/\[ValidateSet\(([^)]*)\)\]\s*\[string\]\$BedrockModelId/) || [])[1];
const psDefault = (script.match(/\[string\]\$BedrockModelId\s*=\s*"([^"]+)"/) || [])[1];
const cfnDefault = (script.match(/BedrockModelId:\s*\r?\n\s*Type: String\s*\r?\n\s*Default: '([^']+)'/) || [])[1];
const cfnAllowedBlock = (script.match(/AllowedValues:\s*\r?\n((?:\s*- '[^']+'\s*\r?\n)+)/) || [])[1];
const cfnAllowed = cfnAllowedBlock ? [...cfnAllowedBlock.matchAll(/- '([^']+)'/g)].map((m) => m[1]) : [];
const iamFoundationModel = (script.match(/arn:aws:bedrock:\*::foundation-model\/([^'\s]+)'/) || [])[1];
const psAllowedList = psAllowed ? [...psAllowed.matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];

// Quita el prefijo geografico de un perfil de inferencia (us., eu., apac., global.).
const toFoundationModelId = (id) => id.replace(/^(us|eu|apac|global)\./, '');

test('el script declara una lista cerrada de modelos y el template CloudFormation la repite igual', () => {
  assert.ok(psAllowedList.length > 0, 'falta [ValidateSet(...)] en el parametro -BedrockModelId');
  assert.ok(cfnAllowed.length > 0, 'falta AllowedValues en el parametro BedrockModelId del template');
  assert.deepEqual([...psAllowedList].sort(), [...cfnAllowed].sort());
});

test('los defaults del script y del template son iguales y pertenecen a la lista permitida', () => {
  assert.ok(psDefault, 'falta el default de -BedrockModelId');
  assert.equal(cfnDefault, psDefault);
  assert.ok(psAllowedList.includes(psDefault));
});

test('cada modelo permitido queda cubierto por el recurso foundation-model del IAM', () => {
  assert.ok(iamFoundationModel, 'falta el ARN foundation-model en bedrock:InvokeModel');
  for (const id of psAllowedList) {
    assert.equal(toFoundationModelId(id), iamFoundationModel, `el IAM no cubre ${id}`);
  }
});

test('el ARN de inference-profile del IAM se construye con el parametro, no con un ID fijo', () => {
  assert.match(script, /inference-profile\/\$\{BedrockModelId\}/);
});

test('.env.example usa un modelo de la lista permitida', () => {
  const envModel = (envExample.match(/^BEDROCK_MODEL_ID=(\S+)/m) || [])[1];
  assert.ok(psAllowedList.includes(envModel), `BEDROCK_MODEL_ID=${envModel} no esta en la lista permitida`);
});

test('el template no define AWS_REGION en la Lambda (variable reservada por el runtime)', () => {
  assert.doesNotMatch(script, /^\s+AWS_REGION:/m);
});
