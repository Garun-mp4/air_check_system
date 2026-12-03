import { createRequire } from 'node:module'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'

import { hashPassword } from 'better-auth/crypto'
import { Pool } from 'pg'
import { changeOwner, ownerEmail } from './owner-account.mjs'

const mode = process.argv[2]
const passwordPolicy = createRequire(import.meta.url)('../password-policy.json')
const passwordFromStdin = process.argv.includes('--password-stdin')
const positionalArguments = process.argv.slice(3).filter((argument) => argument !== '--password-stdin')
const emailArgument = positionalArguments[0]
if (!['bootstrap', 'recover'].includes(mode)) {
  console.error('Usage: node scripts/manage-owner.mjs <bootstrap|recover> [email] [--password-stdin]')
  process.exit(2)
}

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required; run the command inside the backend container or export it first.')
  process.exit(2)
}

if (passwordFromStdin && !emailArgument) {
  console.error('An email address argument is required with --password-stdin.')
  process.exit(2)
}

const readline = passwordFromStdin ? null : createInterface({ input: stdin, output: stdout })

function question(prompt) {
  if (!readline) throw new Error('An email argument is required when reading the password from stdin.')
  return new Promise((resolve) => readline.question(prompt, resolve))
}

async function hiddenQuestion(prompt) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error('A terminal is required so the password is not echoed. Use docker compose exec -it backend ...')
  }
  stdout.write(prompt)
  stdin.setRawMode(true)
  stdin.resume()
  stdin.setEncoding('utf8')
  let value = ''
  return new Promise((resolve, reject) => {
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') {
          cleanup()
          reject(new Error('Cancelled'))
          return
        }
        if (char === '\r' || char === '\n') {
          cleanup()
          stdout.write('\n')
          resolve(value)
          return
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1)
        } else if (char >= ' ') {
          value += char
        }
      }
    }
    const cleanup = () => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
    }
    stdin.on('data', onData)
  })
}

async function readPasswordInput() {
  let input = ''
  for await (const chunk of stdin) input += chunk
  const lines = input.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  if (lines.length !== 2) throw new Error('Password input must contain exactly two lines.')
  return lines
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
const client = await pool.connect()

try {
  const email = ownerEmail(emailArgument ?? (mode === 'bootstrap' ? await question('Owner email: ') : ''))
  const [password, confirmation] = passwordFromStdin
    ? await readPasswordInput()
    : [await hiddenQuestion(`New owner password (${passwordPolicy.minimumLength}+ characters): `), await hiddenQuestion('Repeat password: ')]
  if (password.length < passwordPolicy.minimumLength || password.length > passwordPolicy.maximumLength) {
    throw new Error(`Password must contain ${passwordPolicy.minimumLength}–${passwordPolicy.maximumLength} characters.`)
  }
  if (password !== confirmation) throw new Error('Passwords do not match.')
  const passwordHash = await hashPassword(password)

  await changeOwner(client, mode, email, passwordHash)
  console.log(mode === 'bootstrap' ? `Owner created for ${email}.` : `Owner password recovered for ${email}.`)
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Owner operation failed.')
  process.exitCode = 1
} finally {
  readline?.close()
  client.release()
  await pool.end()
}
