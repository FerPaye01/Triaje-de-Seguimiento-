const { getContext } = require('./config');
const { createDynamoStore } = require('./store/dynamoStore');
const { createRouter } = require('./router');

let cachedStore;
let cachedRouter;

function getStore(ctx) {
  if (!cachedStore) {
    cachedStore = createDynamoStore({
      tableName: ctx.tableName,
      region: ctx.awsRegion,
    });
  }
  return cachedStore;
}

function getRouter() {
  if (!cachedRouter) {
    cachedRouter = createRouter();
  }
  return cachedRouter;
}

async function handler(event) {
  const ctx = getContext();
  const store = getStore(ctx);
  const router = getRouter();
  return router.dispatch(event, store, ctx);
}

module.exports = { handler };
