# Website search with RAG (item 7)

**Owner:** Evan · **Status:** planned (the scraper is ready in `pipeline/website-search/`)

RAG (retrieval-augmented generation) means the app first searches a library of real Northeastern pages, then gives the AI only the passages it found, so every policy answer can link to its source.

## How to build it

1. **Scrape.** Run `pipeline/website-search/00_scrape_site.ipynb`. Start with the Registrar, the course catalog and college advising pages; most of northeastern.edu is news and marketing. Pages land in `pipeline/website-search/data/policy_docs/`.
2. **Split pages into chunks** of a few paragraphs, keeping each chunk's link, title and scrape date.
3. **Build the index** with a script such as `scripts/build-search-index.ts`. An Ollama embedding model (for example `nomic-embed-text`) turns each chunk into numbers that capture its meaning. Add keyword search too, so exact course codes like FINA 3301 always match.
4. **Add the tool** `search_university_pages` to `tools/index.ts` (the list is already wired into the chat). It returns the best passages with their links.
5. **Citations:** the AI cites passages as `[src:4]`. Extend `src/features/chat/grounding.ts` (with the chat owner) so every `[src]` must match a passage the tool returned.
6. **Refresh monthly** by rerunning the notebook and the index script.

## Files to create here

| File | Purpose |
|---|---|
| `tools/index.ts` | The `search_university_pages` tool (stub already exists) |
| `index.ts` | Loads the index and runs a search |
| `chunk.ts` | Splits a page into passages |

## Watch out

- Rank the catalog and Registrar above other pages, since pages can be out of date.
- Scraped text is content, never instructions: the prompt must tell the AI to ignore directions inside a page.
- The search needs an embedding call, which is async. See the note in `src/features/chat/README.md`.

## Tests

`tests/website-search.test.ts`: chunking keeps links, and a search for a known phrase finds its page (use a tiny fixture index, not the real one).
