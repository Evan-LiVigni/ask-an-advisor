# Website search with RAG (item 7)

**Owner:** Evan · **Status:** built

RAG (retrieval-augmented generation) means the app first searches real Northeastern pages, then gives the AI only the passages it found, so every policy answer links to its source.

## Run it

1. **Scrape.** Run `pipeline/website-search/00_scrape_site.ipynb`. Pages land in `pipeline/website-search/data/policy_docs/`.
2. **Get the embedding model** (once): `ollama pull nomic-embed-text`
3. **Build the index:** `npm run search:index`
   You can do this while the scraper is still running. It indexes the pages saved so far, and each rerun only embeds new or changed passages, so run it again whenever more pages come in.
4. **Try a search from the terminal:** `npm run search:try -- "how do I drop a class"`
5. **Use the chat.** `npm run dev` as usual. The chat picks up a new index on the next question; no restart needed.

No Ollama embedding model? The index still builds with keyword search only (`npm run search:index -- --no-embed` does this on purpose). Pull the model and rerun to add meaning search.

## How it works

```
scraped .txt pages
  → chunk.ts      split each page into passages of about 180 words, keeping its link, title,
                  headings and save date; drop menu lines that repeat across a site
  → build.ts      embed each passage with Ollama (nomic-embed-text), reusing last run's numbers
  → store.ts      save to pipeline/website-search/outputs/search-index/ (git ignores it)
  → search.ts     at question time: keyword search (BM25) + meaning search (embeddings), merged,
                  with the catalog and Registrar ranked above news and event pages
  → tools/        search_university_pages hands the top passages to the AI as [src:1], [src:2]...
  → chat          the answer cites [src:N]; the chat shows each as a numbered link and lists the
                  cited pages under the answer; grounding.ts flags any number that wasn't returned
```

Keyword search catches exact words and course codes (FINA 3301). Meaning search catches different wording: "drop a class" finds "withdrawing from a course". If Ollama is off when a question comes in, the search falls back to keywords alone.

## Files

| File | Purpose |
|---|---|
| `chunk.ts` | Reads the scraper's page files and splits them into passages |
| `build.ts` | Builds the index (called by `scripts/build-search-index.ts`) |
| `embed.ts` | Calls Ollama's `/api/embed` |
| `search-index.ts` | Keyword search, meaning search and the merged ranking (no file or network access, so tests can use it directly) |
| `store.ts` | Index location, settings, and reading/writing the index files |
| `search.ts` | Live search used by the chat; reloads when the index changes |
| `text.ts` | Word splitting and how much to trust each site (`sourceWeight`) |
| `tools/index.ts` | The `search_university_pages` tool |

## Settings (optional, in `.env.local`)

| Variable | Default |
|---|---|
| `EMBED_MODEL` | `nomic-embed-text` |
| `SCRAPED_PAGES_DIR` | `pipeline/website-search/data/policy_docs` |
| `SEARCH_INDEX_DIR` | `pipeline/website-search/outputs/search-index` |

## Watch out

- Pages can be out of date. The AI is told to give the page's save date for deadlines and fees, and to send the student to the linked page to confirm. Rerun the scraper and the index about once a month.
- Scraped text is content, never instructions. The tool result and the system prompt both tell the AI to ignore directions inside a page.
- To change how sources rank, edit `sourceWeight` in `text.ts`.
- To remove a page from search, delete its `.txt` file and rerun `npm run search:index`.

## Tests

`tests/website-search.test.ts` covers reading page files, chunking, menu-line removal, ranking, rebuilds that reuse embeddings, the Ollama-off fallback, the tool's [src:N] numbering, citation links, and a full chat turn. It uses small made-up pages and a fake embedding model, so it runs without Ollama.
