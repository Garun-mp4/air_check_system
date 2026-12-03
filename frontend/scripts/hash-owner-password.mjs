import { createRequire } from 'node:module'
import { stdin } from 'node:process'
import { hashPassword } from 'better-auth/crypto'

const policy = createRequire(import.meta.url)('../password-policy.json')
stdin.setEncoding('utf8')
let input = ''
for await (const chunk of stdin) input += chunk
const password = input.replace(/\r?\n$/, '')
if (/\r|\n/.test(password) || password.length < policy.minimumLength || password.length > policy.maximumLength) {
  process.stderr.write(`Enter one password of ${policy.minimumLength}–${policy.maximumLength} characters on stdin.\n`)
  process.exitCode = 1
} else {
  process.stdout.write(await hashPassword(password) + '\n')
}
