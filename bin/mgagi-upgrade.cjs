#!/usr/bin/env node
'use strict';
require('./upgrade.cjs')(process.argv.slice(2)).then(code => process.exit(code));
