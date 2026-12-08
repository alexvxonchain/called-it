// Offline-safe checks for the Blink handler (uses the network for price + blockhash).
import assert from 'node:assert/strict';
import { Keypair, Transaction } from '@solana/web3.js';
import { handle, REGISTRY } from './lib.mjs';

const form = JSON.parse((await handle('GET', '/api/seal')).body);
assert.equal(form.type, 'action');
assert.equal(form.links.actions[0].parameters[0].name, 'token');

const aj = JSON.parse((await handle('GET', '/actions.json')).body);
assert.ok(aj.rules.length >= 1);

const jup = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const one = JSON.parse((await handle('GET', `/api/seal?token=${jup}`)).body);
console.log('title:', one.title);
assert.match(one.title, /\$JUP at \$/);

const who = Keypair.generate().publicKey; // throwaway public key, nothing is signed or sent
const post = await handle('POST', `/api/seal?token=${jup}&note=long%20term`, JSON.stringify({ account: who.toBase58() }));
const pj = JSON.parse(post.body);
assert.equal(post.status, 200, pj.message);
const tx = Transaction.from(Buffer.from(pj.transaction, 'base64'));
assert.equal(tx.feePayer.toBase58(), who.toBase58());
assert.equal(tx.instructions.length, 2);
assert.ok(tx.instructions[0].keys.some((k) => k.pubkey.toBase58() === REGISTRY && !k.isWritable));
const memo = tx.instructions[1].data.toString('utf8');
console.log('memo:', memo);
assert.match(memo, new RegExp(`^calledit:v1\|${jup}\|[0-9.e-]+\|\d{10}\|long term$`));
assert.equal((await handle('POST', '/api/seal?token=x', '{"account":"nope"}')).status, 400);
assert.equal((await handle('OPTIONS', '/api/seal')).status, 204);
console.log('blink: all tests pass');
