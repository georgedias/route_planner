import type { HelpTopic } from './helpTopics'
export function searchTerms(query: string): string[] {
  return [...new Set(query.toLowerCase().trim().split(/\s+/).filter(Boolean))]
}
export function searchHelp(topics: readonly HelpTopic[], query: string): HelpTopic[] {
  const terms = searchTerms(query)
  return topics.map((topic, index) => {
    const title = topic.title.toLowerCase(), keywords = topic.keywords.join(' ').toLowerCase()
    const body = [topic.category, topic.summary, ...topic.blocks.flatMap(b => b.items)].join(' ').toLowerCase()
    const scores = terms.map(term => title.includes(term) ? 10 : keywords.includes(term) ? 6 : body.includes(term) ? 2 : 0)
    return { topic, index, score: scores.reduce<number>((a,b) => a+b,0), matches: scores.every(Boolean) }
  }).filter(r => r.matches).sort((a,b) => b.score-a.score || a.index-b.index).map(r => r.topic)
}
export function highlightHelp(text: string, query: string): { text: string; match: boolean }[] {
  const terms = searchTerms(query).sort((a,b) => b.length-a.length)
  const lower = text.toLowerCase(), parts: {text:string;match:boolean}[] = []
  let i = 0, start = 0
  while (i < text.length) {
    const term = terms.find(t => lower.startsWith(t,i))
    if (!term) { i++; continue }
    if (i > start) parts.push({text:text.slice(start,i),match:false})
    parts.push({text:text.slice(i,i+term.length),match:true}); i += term.length; start=i
  }
  if (start < text.length) parts.push({text:text.slice(start),match:false})
  return parts
}
