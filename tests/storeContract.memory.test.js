'use strict';

const test = require('node:test');
const { createMemoryStore } = require('../src/store/memoryStore');
const { runStoreContract } = require('./storeContract.shared');

runStoreContract(test, 'memoryStore', async () => createMemoryStore());
