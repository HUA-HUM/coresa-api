#!/usr/bin/env node
/**
 * Genera la entrada de MCP_USERS para un usuario del MCP.
 *
 *   npm run mcp:usuario -- arturo
 *
 * Pide la clave sin mostrarla y escribe `usuario:sal:hash`. Esa línea va en
 * MCP_USERS del .env del droplet, separada por coma de las otras. La clave
 * no se guarda en ningún lado.
 */
const { randomBytes, scryptSync } = require('node:crypto');
const readline = require('node:readline');

// En minúscula: el login no distingue mayúsculas, y así el .env queda parejo.
// Puede ser un mail. Los dos puntos y la coma no, porque separan los campos
// y las entradas de MCP_USERS.
const username = String(process.argv[2] ?? '').trim().toLowerCase();
if (!/^[a-z0-9._+@-]+$/.test(username)) {
  console.error('Uso: npm run mcp:usuario -- <usuario>  (letras, números, . _ - + @; puede ser un mail)');
  process.exit(1);
}

function ask(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    rl._writeToOutput = (text) => {
      if (text.includes(prompt)) rl.output.write(text);
    };
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

(async () => {
  const password = await ask('Clave (mínimo 12 caracteres): ');
  if (password.length < 12) {
    console.error('La clave tiene que tener 12 caracteres o más.');
    process.exit(1);
  }
  const again = await ask('Repetila: ');
  if (again !== password) {
    console.error('No coinciden.');
    process.exit(1);
  }
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  console.log(`\n${username}:${salt.toString('hex')}:${hash.toString('hex')}`);
})();
