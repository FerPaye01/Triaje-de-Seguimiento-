const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  QueryCommand,
  UpdateCommand,
  TransactWriteCommand,
} = require('@aws-sdk/lib-dynamodb');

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

function createDynamoStore({ tableName, region }) {
  const rawClient = new DynamoDBClient({ region });
  const docClient = DynamoDBDocumentClient.from(rawClient, {
    marshallOptions: { removeUndefinedValues: true },
  });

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

  async function getCase(userId, caseId) {
    const res = await docClient.send(
      new GetCommand({
        TableName: tableName,
        Key: {
          PK: userPk(userId),
          SK: caseSk(caseId),
        },
      })
    );

    return stripKeys(res.Item);
  }

  async function queryCases(userId) {
    const items = [];
    let exclusiveStartKey;

    do {
      const res = await docClient.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: {
            ':pk': userPk(userId),
            ':prefix': 'CASE#',
          },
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

  async function updateCase(userId, caseId, fields) {
    const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
    if (entries.length === 0) {
      return getCase(userId, caseId);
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
    const items = [];
    let exclusiveStartKey;

    do {
      const res = await docClient.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: {
            ':pk': userPk(userId),
            ':prefix': 'EVENT#',
          },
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

  async function completeSubtaskAtomic(userId, caseId, subtaskId, eventItem, updatedAt) {
    const existingCase = await getCase(userId, caseId);
    if (!existingCase) {
      return { found: false, subtaskFound: false };
    }

    const subtasks = Array.isArray(existingCase.subtasks) ? existingCase.subtasks : [];
    const idx = subtasks.findIndex((s) => s.id === subtaskId);
    if (idx === -1) {
      return { found: true, subtaskFound: false };
    }

    const pk = userPk(userId);
    const cSk = caseSk(caseId);
    const eSk = eventSk(eventItem.eventId);

    try {
      await docClient.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: tableName,
                Key: { PK: pk, SK: cSk },
                UpdateExpression: `SET subtasks[${idx}].done = :done, updatedAt = :updatedAt`,
                ConditionExpression: `attribute_exists(SK) AND subtasks[${idx}].id = :subtaskId`,
                ExpressionAttributeValues: {
                  ':done': true,
                  ':updatedAt': updatedAt,
                  ':subtaskId': subtaskId,
                },
              },
            },
            {
              Put: {
                TableName: tableName,
                Item: {
                  PK: pk,
                  SK: eSk,
                  ...eventItem,
                },
                ConditionExpression: 'attribute_not_exists(SK)',
              },
            },
          ],
        })
      );

      const updatedCase = await getCase(userId, caseId);
      return {
        found: true,
        subtaskFound: true,
        duplicate: false,
        caseItem: updatedCase,
      };
    } catch (err) {
      if (
        err &&
        err.name === 'TransactionCanceledException' &&
        Array.isArray(err.CancellationReasons) &&
        err.CancellationReasons[0]?.Code === 'None' &&
        err.CancellationReasons[1]?.Code === 'ConditionalCheckFailed'
      ) {
        const latestCase = await getCase(userId, caseId);
        return {
          found: true,
          subtaskFound: true,
          duplicate: true,
          caseItem: latestCase,
        };
      }
      throw err;
    }
  }

  return {
    putCase,
    getCase,
    queryCases,
    updateCase,
    putEvent,
    queryEvents,
    completeSubtaskAtomic,
  };
}

module.exports = {
  createDynamoStore,
  userPk,
  caseSk,
  eventSk,
};
