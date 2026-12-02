import { existsSync, readFileSync, readdirSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const documents = ['', 'docs/'].flatMap((directory) =>
  readdirSync(new URL(directory, root), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => ({
      name: directory + entry.name,
      url: new URL(directory + encodeURIComponent(entry.name), root),
    })),
)

for (const { name, url } of documents) {
  const markdown = readFileSync(url, 'utf8')
  // В документации ссылки на файлы начинаются с ./ или ../.
  const links = markdown.matchAll(/\]\((\.{1,2}\/[^\s)]+)\)/g)

  for (const [, target] of links) {
    if (existsSync(new URL(target, url))) continue

    console.error(`${name} — недоступный путь ${target}`)
    process.exitCode = 1
  }
}

if (!process.exitCode) {
  console.log(`Проверены локальные ссылки в Markdown-файлах (${documents.length}).`)
}
