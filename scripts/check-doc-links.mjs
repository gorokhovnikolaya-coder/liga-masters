import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { checkedMarkdownLinksLabel, unavailableLinkLabel } from './constants.ts'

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
  const relativeFileLinks = markdown.matchAll(/\]\((\.{1,2}\/[^\s)]+)\)/g)

  for (const [, target] of relativeFileLinks) {
    if (existsSync(new URL(target, url))) {
      continue
    }

    console.error(`${name} — ${unavailableLinkLabel} ${target}`)
    process.exitCode = 1
  }
}

if (!process.exitCode) {
  console.log(`${checkedMarkdownLinksLabel} (${documents.length}).`)
}
