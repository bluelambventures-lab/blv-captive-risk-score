<p align="center">
  <a href="https://bluelambventures-lab.github.io/blv-captive-risk-score/"><img src="docs/preview.png" alt="Captive risk score: a sample property's score, how it compares with the portfolio, and its expected losses" width="900"></a>
</p>
<h3 align="center"><a href="https://bluelambventures-lab.github.io/blv-captive-risk-score/">Open the live tool →</a></h3>

# BLV Captive Risk Score

A browser tool from Blue Lamb Ventures that scores buildings for a group insurance captive. A score of 100 is the portfolio average. It covers rentals, community land trusts, co-ops and tenancies in common (TIC).

**The sample data is invented.** The tool is for feasibility discussions. It isn't an actuarial opinion, a rate filing, or legal or tax advice.

## What it does

- **Score a property:** the score, what drives it, and what improvements could save
- **Fund the captive:** retention, funding confidence, reinsurance, surplus and member contributions
- **Check the model:** lift on members the model hasn't seen, and factor relativities with ranges
- **Use your data:** load a CSV and refit. The file stays in the browser
- **Make it real:** steps, method and sources

## Data

`captive-data-template.csv` shows the columns. Use one row per building per year, including years with no claims. A co-op or TIC building gets one row a year, not one per member or co-owner. Any column beyond the required ones becomes a rating factor.

**Never commit real claims data here.** `.gitignore` blocks other CSV and Excel files.

## Files

- `docs/index.html`, `docs/app.js`: the page, served by GitHub Pages from `main` / `docs`
- `docs/engine.js`: the models. Poisson claim counts and gamma claim sizes with log links, a ridge penalty chosen by five-fold testing on whole members, and a simulation of captive results
- `test/`: run with `node --test`

There is no build step and there are no dependencies. To run it locally: `python3 -m http.server --directory docs`, then open http://localhost:8000.
