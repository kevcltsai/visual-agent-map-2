export type TopicId = string;
export interface Topic { readonly id: TopicId; readonly title: string; readonly parentId: TopicId | null; }
export interface TopicMap { readonly id: string; readonly title: string; readonly topics: readonly Topic[]; }
export type MapCommand =
  | { readonly type: "add-topic"; readonly id: TopicId; readonly title: string; readonly parentId: TopicId | null }
  | { readonly type: "rename-topic"; readonly id: TopicId; readonly title: string }
  | { readonly type: "remove-topic"; readonly id: TopicId };

export function createMap(id: string, title: string): TopicMap {
  requireText(id, "map id"); requireText(title, "map title");
  return { id, title, topics: [] };
}
function requireText(value: string, field: string): void {
  if (!value.trim()) throw new Error(`Invalid ${field}: must not be blank`);
}
export function applyCommand(map: TopicMap, command: MapCommand): TopicMap {
  switch (command.type) {
    case "add-topic": {
      requireText(command.id, "topic id"); requireText(command.title, "topic title");
      if (map.topics.some(t => t.id === command.id)) throw new Error("Duplicate topic id");
      if (command.parentId !== null && !map.topics.some(t => t.id === command.parentId)) throw new Error("Missing parent topic");
      return { ...map, topics: [...map.topics, { id: command.id, title: command.title, parentId: command.parentId }] };
    }
    case "rename-topic": {
      requireText(command.title, "topic title");
      if (!map.topics.some(t => t.id === command.id)) throw new Error("Missing topic");
      return { ...map, topics: map.topics.map(t => t.id === command.id ? { ...t, title: command.title } : t) };
    }
    case "remove-topic": {
      if (!map.topics.some(t => t.id === command.id)) throw new Error("Missing topic");
      const removed = new Set([command.id]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const t of map.topics) if (t.parentId !== null && removed.has(t.parentId) && !removed.has(t.id)) { removed.add(t.id); changed = true; }
      }
      return { ...map, topics: map.topics.filter(t => !removed.has(t.id)) };
    }
  }
}
