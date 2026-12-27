# Release verification

Tested on 27 December 2026 against [f6be9ca](https://github.com/Aryan2311/Twiggy/tree/f6be9ca) and the [public deployment](https://twiggy-rho.vercel.app). [GitHub Actions run](https://github.com/Aryan2311/Twiggy/actions/runs/52115908905) passed for that revision.

| Check                                                                 | Result                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run check`                                                       | ESLint and Prettier passed. 87 tests passed, none skipped.                                                                                                                                                   |
| `npm run test:pg`                                                     | 39 tests passed on temporary PostgreSQL. These overlap the main suite.                                                                                                                                       |
| Offline evaluation                                                    | 35/40 tasks passed, zero measured constraint violations, 1.775 MCP calls per prompt, 34 ms mean local latency, USD 0 model cost.                                                                             |
| Availability audit                                                    | Five exact previews and five safe refusals verified. The five refusals remain misses in the original score.                                                                                                  |
| `npm run check:deploy -- https://twiggy-rho.vercel.app`               | Public assets, health, token, tool discovery, constraint checks, stale approval rejection and streamed recommendations passed.                                                                               |
| `npm run check:inspector -- https://twiggy-rho.vercel.app --simulate` | Inspector discovered eight typed tools, rejected an invalid approval, placed a simulated order, tracked it and cancelled it. The cart was empty afterward. Anonymous and revoked requests returned HTTP 401. |

## Public demo

In Chrome Incognito, the root URL opened Genie with a guest session. **Spicy & quick** returned three vegetarian options priced at ₹272, ₹272 and ₹286 with ETAs of 18, 25 and 29 minutes.

In a separate fresh guest session, the original spicy vegetarian request produced a ₹272 Mysore Masala Dosa preview. “Make it two” exceeded the ₹300 limit and left the cart at ₹272. “Preview order” followed by “no thanks” declined checkout and kept the item.

These checks describe one run. The benchmark uses the supplied sample prompts and excludes model inference. The competition's hidden tests, third-party assistant interfaces, future uptime and unlisted allergens are outside its scope. See [evaluation methodology](../README.md#evaluation).
