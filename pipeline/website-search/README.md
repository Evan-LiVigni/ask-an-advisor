# Website scraper for item 7

`00_scrape_site.ipynb` reads a list of Northeastern websites, follows their links, and saves each page's text with its link. Open it in VS Code (or Jupyter), check the `SITES` list in the Settings cell, and click **Run All**.

- The list starts with the advising sources the chat needs most: the Registrar, the undergraduate catalog and its academic policies, the Student Handbook, Student Financial Services, Global Services, and each college's advising pages. Your general Northeastern sites come after.
- A site can have its own page limit: write it as `("https://...", 150)`. Plain links use `MAX_PAGES_PER_SITE`.
- Sites are scraped side by side, so the run takes about as long as the slowest site, not the total of all of them. It stops after `MAX_MINUTES` (2 hours) either way.
- Pages are saved to `data/policy_docs/` here, and the page list to `outputs/scraped_sources.csv`. Both are in the repo (the December 2026 scrape, 1,266 pages), so teammates can build the search index without scraping again. Rerun the notebook to refresh them.
- It follows each site's robots.txt rules, skips any page that takes over 30 seconds or is over 15 MB, and gives up on a site after 20 pages in a row with nothing new.
- Clicking **Interrupt** stops it cleanly and keeps everything saved so far.
- Athletics (nuhuskies.com) is off by default: it builds its pages with JavaScript, so the scraper sees only menu text.

Needs Python 3 with `requests`, `beautifulsoup4`, `pypdf` and `pandas`; the notebook's second cell installs them.

## Next: the search index

You don't have to wait for the scraper to finish. In a terminal at the project folder, run:

```
npm run search:index
```

It reads whatever pages are saved so far and writes the index to `outputs/search-index/`. Run it again later and it only does the work for new or changed pages. Details are in `src/features/website-search/README.md`.
