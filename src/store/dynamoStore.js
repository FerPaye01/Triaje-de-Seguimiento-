const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  QueryCommand,
  UpdateCommand,
  TransactWriteCommand,
} = require('@aws-sdk/lib-dynamodb');
const { ConflictError } = require('../errors');
const { FOCUS_STATE_SK, MAX_FOCUS_ATTEMPTS, nextFocusInstant } = require('./focusState');

// Reintentos ante TransactionConflict (otra transaccion concurrente sobre los mismos items).
// El SDK no reintenta TransactionCanceledException por si solo.
const MAX_TRANSACTION_ATTEMPTS = 3;

function userPk(userId) {
  return `USER#${userId}`;
}

function caseSk(caseId) {
  return `CASE#${caseId}`;
}

function eventSk(eventId) {
  return `EVENT#${eventId}`;
}

function stripKeys(item) {
  if (!item) return null;
  const { PK, SK, ...rest } = item;
  return rest;
}

function isTransactionCanceled(err) {
  return Boolean(err && err.name === 'TransactionCanceledException');
}

function cancellationCodes(err) {
  return Array.isArray(err?.CancellationReasons) ? err.CancellationReasons.map((r) => r?.Code || 'None') : [];
}

function isOnlyTransactionConflict(err) {
  const codes = cancellationCodes(err);
  return isTransactionCanceled(err)
    && codes.includes('TransactionConflict')
    && !codes.includes('ConditionalCheckFailed');
}

function createDynamoStore({ tableName, region, docClient: injectedDocClient } = {}) {
  // docClient inyectable SOLO para pruebas locales (evita tocar AWS). En produccion no se pasa
  // y se crea el cliente real; el comportamiento por defecto no cambia.
  const docClient = injectedDocClient || DynamoDBDocumentClient.from(
    new DynamoDBClient({ region }),
    { marshallOptions: { removeUndefinedValues: true } }
  );

  // Ejecuta una transaccion reintentando solo ante TransactionConflict.
  async function sendTransaction(input) {
    for (let attempt = 1; attempt <= MAX_TRANSACTION_ATTEMPTS; attempt++) {
      try {
        return await docClient.send(new TransactWriteCommand(input));
      } catch (err) {
        if (!isOnlyTransactionConflict(err)) throw err;
      }
    }
    throw new ConflictError('CONCURRENT_UPDATE', 'the resource is being modified concurrently; retry the request');
  }

  async function putCase(caseItem) {
    const item = {
      PK: userPk(caseItem.userId),
      SK: caseSk(caseItem.caseId),
      ...caseItem,
    };

    await docClient.send(
      new PutCommand({
        TableName: tableName,
        Item: item,
      })
    );

    return stripKeys(item);
  }

  /**
   * Crea el Case y su evento case_created en UNA transaccion (todo-o-nada). Ambos Put con
   * attribute_not_exists(SK); en la misma transaccion el caso pasa a ser el caso activo.
   *
   * Resultado:
   * - `{ created: true, caseItem }` si se escribio.
   * - `{ created: false, caseItem }` si el Case ya existia (repeticion de una creacion con la misma
   *   clave de idempotencia, o reintento del SDK tras un commit cuya respuesta se perdio). El modulo
   *   decide si es una repeticion valida comparando el contenido.
   * Lanza ConflictError si el evento existe pero el Case no (estado que ningun flujo normal produce).
   */
  async function createCaseWithEventAtomic(caseItem, eventItem) {
    const caseEntry = {
      PK: userPk(caseItem.userId),
      SK: caseSk(caseItem.caseId),
      ...caseItem,
    };
    const eventEntry = {
      PK: userPk(eventItem.userId),
      SK: eventSk(eventItem.eventId),
      ...eventItem,
    };

    try {
      await sendTransaction({
        TransactItems: [
          { Put: { TableName: tableName, Item: caseEntry, ConditionExpression: 'attribute_not_exists(SK)' } },
          { Put: { TableName: tableName, Item: eventEntry, ConditionExpression: 'attribute_not_exists(SK)' } },
          // El caso recien creado pasa a ser el caso activo (la UI lo abre), SIN context_switch:
          // case_created ya representa ese momento (Req 5.2). Incrementa version para que un foco
          // concurrente que leyo el estado anterior se reevalue.
          // activeSince solo se fija si no existe: es la base del orden de los context_switch
          // (nextFocusInstant) y la hora de esta creacion podria ser anterior al ultimo cambio si el
          // reloj de esta instancia va atrasado.
          {
            Update: {
              TableName: tableName,
              Key: { PK: userPk(caseItem.userId), SK: FOCUS_STATE_SK },
              UpdateExpression: 'SET #userId = :userId, #active = :caseId, #since = if_not_exists(#since, :since) ADD #version :one',
              ExpressionAttributeNames: {
                '#userId': 'userId',
                '#active': 'activeCaseId',
                '#since': 'activeSince',
                '#version': 'version',
              },
              ExpressionAttributeValues: {
                ':userId': caseItem.userId,
                ':caseId': caseItem.caseId,
                ':since': eventItem.occurredAt,
                ':one': 1,
              },
            },
          },
        ],
      });
      return { created: true, caseItem: stripKeys(caseEntry) };
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      const [caseCode, eventCode] = cancellationCodes(err);
      if (caseCode === 'ConditionalCheckFailed') {
        const existing = await getCase(caseItem.userId, caseItem.caseId, { consistent: true });
        if (existing) return { created: false, caseItem: existing };
      }
      if (eventCode === 'ConditionalCheckFailed') {
        throw new ConflictError('EVENT_ID_COLLISION', 'the creation event already exists without its case');
      }
      throw err;
    }
  }

  async function getCase(userId, caseId, { consistent = false } = {}) {
    const res = await docClient.send(
      new GetCommand({
        TableName: tableName,
        Key: {
          PK: userPk(userId),
          SK: caseSk(caseId),
        },
        ConsistentRead: consistent,
      })
    );

    return stripKeys(res.Item);
  }

  // Lecturas fuertemente consistentes: la analitica y la lista deben reflejar la escritura que la
  // UI acaba de confirmar (p. ej. PATCH de subtarea seguido de GET /analytics). Cuesta el doble de
  // RCU que una lectura eventual; con el volumen de la demo es despreciable.
  async function queryByPrefix(userId, prefix) {
    const items = [];
    let exclusiveStartKey;

    do {
      const res = await docClient.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: {
            ':pk': userPk(userId),
            ':prefix': prefix,
          },
          ConsistentRead: true,
          ExclusiveStartKey: exclusiveStartKey,
        })
      );

      if (res.Items) {
        for (const item of res.Items) {
          items.push(stripKeys(item));
        }
      }
      exclusiveStartKey = res.LastEvaluatedKey;
    } while (exclusiveStartKey);

    return items;
  }

  async function queryCases(userId) {
    return queryByPrefix(userId, 'CASE#');
  }

  async function updateCase(userId, caseId, fields) {
    const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
    if (entries.length === 0) {
      return getCase(userId, caseId, { consistent: true });
    }

    const expressionAttributeNames = {};
    const expressionAttributeValues = {};
    const setClauses = [];

    entries.forEach(([key, value], index) => {
      const nameAlias = `#f${index}`;
      const valueAlias = `:v${index}`;
      expressionAttributeNames[nameAlias] = key;
      expressionAttributeValues[valueAlias] = value;
      setClauses.push(`${nameAlias} = ${valueAlias}`);
    });

    try {
      const res = await docClient.send(
        new UpdateCommand({
          TableName: tableName,
          Key: {
            PK: userPk(userId),
            SK: caseSk(caseId),
          },
          UpdateExpression: `SET ${setClauses.join(', ')}`,
          ConditionExpression: 'attribute_exists(SK)',
          ExpressionAttributeNames: expressionAttributeNames,
          ExpressionAttributeValues: expressionAttributeValues,
          ReturnValues: 'ALL_NEW',
        })
      );
      return stripKeys(res.Attributes);
    } catch (err) {
      if (err && err.name === 'ConditionalCheckFailedException') {
        return null;
      }
      throw err;
    }
  }

  /**
   * Persiste el resultado de triaje SOLO si el caso aun no tiene uno. Evita que dos triajes
   * concurrentes se sobrescriban (incluidas subtareas ya completadas).
   * Resultado: `{ found: false }`, `{ found: true, saved: true, caseItem }` o
   * `{ found: true, saved: false, caseItem }` (otro triaje gano; caseItem trae el ganador).
   */
  async function saveTriageResult(userId, caseId, triageResult, updatedAt) {
    try {
      const res = await docClient.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { PK: userPk(userId), SK: caseSk(caseId) },
          UpdateExpression: 'SET #tr = :tr, #priority = :priority, #subtasks = :subtasks, #updatedAt = :updatedAt',
          ConditionExpression: 'attribute_exists(SK) AND (attribute_not_exists(#tr) OR attribute_type(#tr, :nullType))',
          ExpressionAttributeNames: {
            '#tr': 'triageResult',
            '#priority': 'priority',
            '#subtasks': 'subtasks',
            '#updatedAt': 'updatedAt',
          },
          ExpressionAttributeValues: {
            ':tr': triageResult,
            ':priority': triageResult.priority,
            ':subtasks': triageResult.subtasks,
            ':updatedAt': updatedAt,
            ':nullType': 'NULL',
          },
          ReturnValues: 'ALL_NEW',
        })
      );
      return { found: true, saved: true, caseItem: stripKeys(res.Attributes) };
    } catch (err) {
      if (!(err && err.name === 'ConditionalCheckFailedException')) throw err;
      const latest = await getCase(userId, caseId, { consistent: true });
      if (!latest) return { found: false };
      return { found: true, saved: false, caseItem: latest };
    }
  }

  async function putEvent(eventItem) {
    const item = {
      PK: userPk(eventItem.userId),
      SK: eventSk(eventItem.eventId),
      ...eventItem,
    };

    try {
      await docClient.send(
        new PutCommand({
          TableName: tableName,
          Item: item,
          ConditionExpression: 'attribute_not_exists(SK)',
        })
      );
      return { accepted: true, duplicate: false };
    } catch (err) {
      if (err && err.name === 'ConditionalCheckFailedException') {
        return { accepted: true, duplicate: true };
      }
      throw err;
    }
  }

  async function queryEvents(userId) {
    return queryByPrefix(userId, 'EVENT#');
  }

  /**
   * Marca una subtarea como completada y registra subtask_completed en UNA transaccion.
   * `extraFields` (p. ej. `{ status }`) se aplica en el mismo Update: todo-o-nada.
   *
   * La condicion exige que la subtarea siga sin completar. Si la transaccion se cancela se relee
   * el caso con lectura consistente para decidir:
   * - subtarea ya completada => repeticion idempotente (`duplicate: true`);
   * - el evento existe pero la subtarea NO esta completada => ConflictError(EVENT_ID_COLLISION):
   *   nunca se responde exito sin haber aplicado el cambio.
   */
  async function completeSubtaskAtomic(userId, caseId, subtaskId, eventItem, updatedAt, extraFields = {}) {
    const existingCase = await getCase(userId, caseId, { consistent: true });
    if (!existingCase) {
      return { found: false, subtaskFound: false };
    }

    const subtasks = Array.isArray(existingCase.subtasks) ? existingCase.subtasks : [];
    const idx = subtasks.findIndex((s) => s.id === subtaskId);
    if (idx === -1) {
      return { found: true, subtaskFound: false };
    }
    if (subtasks[idx].done === true) {
      return { found: true, subtaskFound: true, duplicate: true, caseItem: existingCase };
    }

    const names = { '#subtasks': 'subtasks', '#done': 'done', '#id': 'id', '#updatedAt': 'updatedAt' };
    const values = { ':done': true, ':updatedAt': updatedAt, ':subtaskId': subtaskId };
    const setClauses = [`#subtasks[${idx}].#done = :done`, '#updatedAt = :updatedAt'];
    Object.entries(extraFields)
      .filter(([, value]) => value !== undefined)
      .forEach(([key, value], i) => {
        names[`#x${i}`] = key;
        values[`:x${i}`] = value;
        setClauses.push(`#x${i} = :x${i}`);
      });

    const pk = userPk(userId);
    try {
      await sendTransaction({
        TransactItems: [
          {
            Update: {
              TableName: tableName,
              Key: { PK: pk, SK: caseSk(caseId) },
              UpdateExpression: `SET ${setClauses.join(', ')}`,
              // attribute_not_exists: una subtarea sin `done` cuenta como pendiente (igual que
              // memoryStore). En DynamoDB `<>` contra un atributo inexistente evalua a falso.
              ConditionExpression: `attribute_exists(SK) AND #subtasks[${idx}].#id = :subtaskId AND (attribute_not_exists(#subtasks[${idx}].#done) OR #subtasks[${idx}].#done <> :done)`,
              ExpressionAttributeNames: names,
              ExpressionAttributeValues: values,
            },
          },
          {
            Put: {
              TableName: tableName,
              Item: { PK: pk, SK: eventSk(eventItem.eventId), ...eventItem },
              ConditionExpression: 'attribute_not_exists(SK)',
            },
          },
        ],
      });
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      const latest = await getCase(userId, caseId, { consistent: true });
      if (!latest) return { found: false, subtaskFound: false };
      const current = (latest.subtasks || []).find((s) => s.id === subtaskId);
      if (!current) return { found: true, subtaskFound: false };
      if (current.done === true) {
        return { found: true, subtaskFound: true, duplicate: true, caseItem: latest };
      }
      const [, eventCode] = cancellationCodes(err);
      if (eventCode === 'ConditionalCheckFailed') {
        throw new ConflictError('EVENT_ID_COLLISION', 'an event with this id already exists but the subtask is not completed');
      }
      throw new ConflictError('CONCURRENT_UPDATE', 'the case changed while completing the subtask; retry the request');
    }

    const updatedCase = await getCase(userId, caseId, { consistent: true });
    return { found: true, subtaskFound: true, duplicate: false, caseItem: updatedCase };
  }

  async function getFocusState(userId) {
    const res = await docClient.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: userPk(userId), SK: FOCUS_STATE_SK },
        ConsistentRead: true,
      })
    );
    return stripKeys(res.Item);
  }

  /**
   * Registra que el usuario enfoca `caseId`. El backend decide si es un cambio real de caso activo:
   * - mismo caso activo => `{ found: true, switched: false, state }`, sin escribir nada;
   * - caso distinto => UNA transaccion: el caso existe (ConditionCheck) + estado de foco con
   *   version esperada (concurrencia optimista) + evento context_switch nuevo.
   *   => `{ found: true, switched: true, event, state }`;
   * - caso inexistente => `{ found: false }`.
   *
   * Si otra escritura cambio el estado entre la lectura y la transaccion (otra pestana, una
   * creacion), se relee y se vuelve a decidir; tras MAX_FOCUS_ATTEMPTS lanza
   * ConflictError(CONCURRENT_UPDATE). occurredAt lo fija el servidor y es estrictamente creciente
   * por usuario (ver nextFocusInstant).
   */
  async function focusCaseAtomic(userId, caseId, { now, eventId, sessionId = null }) {
    const pk = userPk(userId);
    for (let attempt = 1; attempt <= MAX_FOCUS_ATTEMPTS; attempt++) {
      const state = await getFocusState(userId);
      if (state && state.activeCaseId === caseId) {
        return { found: true, switched: false, state };
      }

      const occurredAt = nextFocusInstant(now, state?.activeSince);
      const nextState = {
        userId,
        activeCaseId: caseId,
        activeSince: occurredAt,
        version: (state?.version || 0) + 1,
      };
      const eventItem = { eventId, eventType: 'context_switch', userId, caseId, sessionId, occurredAt };

      const stateCondition = state
        ? { ConditionExpression: '#version = :expected', ExpressionAttributeNames: { '#version': 'version' }, ExpressionAttributeValues: { ':expected': state.version } }
        : { ConditionExpression: 'attribute_not_exists(SK)' };

      try {
        await sendTransaction({
          TransactItems: [
            { ConditionCheck: { TableName: tableName, Key: { PK: pk, SK: caseSk(caseId) }, ConditionExpression: 'attribute_exists(SK)' } },
            { Put: { TableName: tableName, Item: { PK: pk, SK: FOCUS_STATE_SK, ...nextState }, ...stateCondition } },
            { Put: { TableName: tableName, Item: { PK: pk, SK: eventSk(eventId), ...eventItem }, ConditionExpression: 'attribute_not_exists(SK)' } },
          ],
        });
        return { found: true, switched: true, event: eventItem, state: nextState };
      } catch (err) {
        if (!isTransactionCanceled(err)) throw err;
        const [caseCode, stateCode, eventCode] = cancellationCodes(err);
        if (caseCode === 'ConditionalCheckFailed') return { found: false };
        if (eventCode === 'ConditionalCheckFailed') {
          throw new ConflictError('EVENT_ID_COLLISION', 'the context_switch event id already exists');
        }
        if (stateCode === 'ConditionalCheckFailed') continue; // el estado cambio: releer y decidir
        throw err;
      }
    }
    throw new ConflictError('CONCURRENT_UPDATE', 'the active case is being changed concurrently; retry the request');
  }

  return {
    putCase,
    createCaseWithEventAtomic,
    getCase,
    queryCases,
    updateCase,
    saveTriageResult,
    putEvent,
    queryEvents,
    completeSubtaskAtomic,
    getFocusState,
    focusCaseAtomic,
  };
}

module.exports = {
  createDynamoStore,
  userPk,
  caseSk,
  eventSk,
};
