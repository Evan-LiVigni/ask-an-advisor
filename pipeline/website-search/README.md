# Website scraper for item 7

`00_scrape_site.ipynb` reads a list of Northeastern websites, follows their links, and saves each page's text with its link. Open it in VS Code (or Jupyter), check the `SITES` list in the Settings cell, and click **Run All**.

- Pages are saved to `data/policy_docs/` here, and the page list to `outputs/scraped_sources.csv`. Git ignores both, so each teammate rebuilds them by running the notebook (or the team decides to commit them).
- It follows each site's robots.txt rules, skips any page that takes over 30 seconds or is over 15 MB, and stops the run after 2 hours.
- Several Northeastern sites ask for 10 to 30 seconds between pages, so a full run is slow. For advising answers, the Registrar, course catalog and college advising pages matter most.
- Athletics (nuhuskies.com) is off by default: it builds its pages with JavaScript, so the scraper sees only menu text.

Needs Python 3 with `requests`, `beautifulsoup4`, `pypdf` and `pandas`; the notebook's second cell installs them.
