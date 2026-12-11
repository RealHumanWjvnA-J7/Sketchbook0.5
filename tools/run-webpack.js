#!/usr/bin/env node
'use strict';

/**
 * Cross-platform launcher for webpack 4.
 *
 * Node.js 17+ ships with OpenSSL 3, which rejects webpack 4's MD4 hashing
 * (`error:0308010C:digital envelope routines::unsupported`). Enabling the
 * OpenSSL legacy provider for the child process keeps webpack 4 working on
 * modern Node versions while remaining a no-op on older ones.
 *
 * Usage:
 *   node tools/run-webpack.js webpack --config webpack.prod.js
 *   node tools/run-webpack.js webpack-dev-server --config webpack.dev.js
 */

const { spawnSync } = require('child_process');

function nodeMajorVersion() {
    return parseInt(process.versions.node.split('.')[0], 10);
}

function resolveBin(name) {
    if (name === 'webpack') return require.resolve('webpack/bin/webpack.js');
    if (name === 'webpack-dev-server') return require.resolve('webpack-dev-server/bin/webpack-dev-server.js');
    throw new Error('Unknown webpack binary: ' + name);
}

const binName = process.argv[2];
const forwardedArgs = process.argv.slice(3);

if (!binName) {
    console.error('Usage: node tools/run-webpack.js <webpack|webpack-dev-server> [args...]');
    process.exit(1);
}

const env = Object.assign({}, process.env);

if (nodeMajorVersion() >= 17) {
    const legacyFlag = '--openssl-legacy-provider';
    const nodeOptions = env.NODE_OPTIONS || '';
    if (nodeOptions.indexOf(legacyFlag) === -1) {
        env.NODE_OPTIONS = (nodeOptions + ' ' + legacyFlag).trim();
    }
}

const result = spawnSync(process.execPath, [resolveBin(binName)].concat(forwardedArgs), {
    stdio: 'inherit',
    env: env,
});

if (result.error) {
    console.error(result.error);
    process.exit(1);
}

process.exit(result.status === null ? 1 : result.status);
