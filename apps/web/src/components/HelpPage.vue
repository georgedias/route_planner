<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { helpTopics } from '../help/helpTopics'
import { highlightHelp, searchHelp } from '../help/helpSearch'
const emit = defineEmits<{planner: []; settings: []}>()
const query = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
const searching = computed(() => !!query.value.trim())
const results = computed(() => searchHelp(helpTopics, query.value))
const categories = [...new Set(helpTopics.map(t => t.category))]
function clearSearch() { query.value = ''; searchInput.value?.focus() }
async function jump(id: string) {
  await nextTick()
  const target = document.getElementById(id)
  target?.focus({preventScroll:true}); target?.scrollIntoView({block:'start'})
}
</script>
<template>
  <main class="help-page">
    <section id="help-home" class="help-hero panel" tabindex="-1">
      <span class="section-label">ENDURANCE ROUTE PLANNER</span>
      <h1>Help &amp; User Guide</h1>
      <p>Learn how to plan endurance routes, optimize pacing, discover places and modify routes.</p>
      <label for="help-search">Search Help by topic or keyword</label>
      <div class="help-search">
        <input id="help-search" ref="searchInput" v-model="query" type="search" placeholder="Try Auto Compute, POI, or GPX" @keydown.esc.prevent="clearSearch" />
        <button type="button" class="secondary-btn" @click="clearSearch">Clear search</button>
      </div>
      <p role="status" aria-live="polite">{{ results.length }} {{ results.length === 1 ? 'topic' : 'topics' }} {{ searching ? 'found' : 'available' }}</p>
      <template v-if="searching">
        <p v-if="!results.length">No matching topics. Try fewer words or clear the search to browse all topics.</p>
        <ul v-else class="help-results">
          <li v-for="topic in results" :key="topic.id">
            <a :href="'#'+topic.id" @click.prevent="jump(topic.id)"><template v-for="(part,i) in highlightHelp(topic.title,query)" :key="i"><mark v-if="part.match">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></a>
            <p><template v-for="(part,i) in highlightHelp(topic.summary,query)" :key="i"><mark v-if="part.match">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></p>
          </li>
        </ul>
      </template>
      <nav v-else aria-label="Help topics">
        <div v-for="category in categories" :key="category" class="help-category">
          <h2>{{ category }}</h2>
          <div class="help-quick-links"><a v-for="topic in helpTopics.filter(t=>t.category===category)" :key="topic.id" :href="'#'+topic.id" @click.prevent="jump(topic.id)">{{ topic.title }}</a></div>
        </div>
      </nav>
    </section>
    <div class="help-content">
      <section v-for="topic in results" :id="topic.id" :key="topic.id" class="help-section panel" tabindex="-1">
        <h2><template v-for="(part,i) in highlightHelp(topic.title,query)" :key="i"><mark v-if="part.match">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></h2>
        <component :is="block.kind" v-for="(block,b) in topic.blocks" :key="b">
          <template v-for="(item,j) in block.items" :key="j">
            <component :is="block.kind === 'ul' || block.kind === 'ol' ? 'li' : 'span'"><template v-for="(part,i) in highlightHelp(item,query)" :key="i"><mark v-if="part.match">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></component>
          </template>
        </component>
        <a href="#help-home" @click.prevent="jump('help-home')">Top</a>
      </section>
    </div>
    <div class="help-footer-actions">
      <button class="secondary-btn" @click="emit('planner')">Back to Route Planner</button>
      <button class="primary-btn" @click="emit('settings')">Open Settings</button>
    </div>
  </main>
</template>
<style scoped>
.help-page {
  width: min(1000px, calc(100% - 40px));
  margin: 28px auto 40px;
  padding-bottom: 24px;
}

.help-hero {
  padding: 28px;
  margin-bottom: 18px;
}

.help-hero h1 {
  margin: 8px 0;
  font-size: clamp(1.6rem, 3vw, 2.2rem);
}

.help-hero p {
  max-width: 720px;
  margin: 0;
  color: var(--muted, #9aa8b7);
  line-height: 1.6;
}

.help-quick-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 20px;
}

.help-quick-links a {
  display: inline-flex;
  padding: 7px 11px;
  border: 1px solid var(--border, #263748);
  border-radius: 999px;
  color: var(--text, inherit);
  text-decoration: none;
  font-size: 0.85rem;
}

.help-quick-links a:hover {
  border-color: var(--accent, #36c98b);
}

.help-content {
  display: grid;
  gap: 14px;
}

.help-section {
  padding: 22px 26px;
  scroll-margin-top: 20px;
}

.help-section h2 {
  margin: 0 0 12px;
  font-size: 1.12rem;
}

.help-section p,
.help-section li {
  color: var(--muted, #9aa8b7);
  line-height: 1.65;
}

.help-section p {
  margin: 8px 0;
}

.help-section ul,
.help-section ol {
  display: grid;
  gap: 7px;
  margin: 10px 0;
  padding-left: 22px;
}

.help-section strong {
  color: var(--text, #e8eef5);
}

.help-footer-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 18px;
}
@media (max-width: 560px) { .help-page { width: calc(100% - 24px); margin: 16px auto; } .help-hero, .help-section { padding: 16px; } .help-footer-actions { flex-wrap: wrap; } }

.help-search { display:flex; gap:8px; flex-wrap:wrap; margin:18px 0 8px; }
.help-search input { flex:1; min-width:0; padding:10px; color:var(--text,#e8eef5); background:var(--panel,#142535); border:1px solid var(--border,#63778a); border-radius:6px; }
.help-search input:focus-visible, .help-page a:focus-visible, .help-page button:focus-visible { outline:2px solid var(--accent,#36c98b); outline-offset:3px; }
.help-results { display:grid; gap:8px; padding-left:0; list-style:none; }
.help-results a { color:var(--text,#e8eef5); }
.help-category { margin-top:12px; }
.help-page mark { background:#facc15; color:#17212b; border-radius:2px; }
.help-section:focus { outline:2px solid var(--accent,#36c98b); }
</style>
