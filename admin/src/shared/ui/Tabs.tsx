import * as Tabs from '@radix-ui/react-tabs'
import type { ReactNode } from 'react'

export function SectionTabs({ items, label }: { items: Record<string, ReactNode>; label: string }) {
  const names = Object.keys(items)
  return (
    <Tabs.Root defaultValue={names[0]} className="form-stack">
      <Tabs.List aria-label={label}>
        {names.map((name) => (
          <Tabs.Trigger key={name} value={name}>
            {name}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {Object.entries(items).map(([name, content]) => (
        <Tabs.Content key={name} value={name} forceMount className="form-stack">
          {content}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  )
}
