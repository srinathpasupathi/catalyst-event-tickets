'use strict';
const { createHandler } = require('./lib/app');
const { getStore } = require('./lib/store');

module.exports = createHandler({ getStore, staffKey: process.env.STAFF_KEY });
