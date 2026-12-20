# Viinilehti wine search

Verified on December 20, 2026. A single broad search returned enough data
for a local +2 filter. No per-wine requests or incremental crawl needed.

## Reproduce the search

The public search at https://viinilehti.fi/viinit/ uses two GET requests
at `https://viinilehti.fi/wp-admin/admin-ajax.php`:

1. Send `action=sl_nonces`. Read `data.search` from the JSON response.
2. URL-encode the following parameters, using that value for `_nonce`:

   ```text
   action=sl_wine_search
   _nonce=<data.search>
   q=
   selectedTerms={}
   filters={"minPoints":2}
   sort=points
   ```

Check `success` and compare `data.posts.length` with `data.total` before
claiming complete results. The response contained 7,034 of 7,034 rows
(about 4.3 MB), despite `per_page: 20`. It reported one page. This covers
that search, not necessarily every historical review.

For a name search, `q=Riscal`, `filters={}`, and no `sort` returned four
matches, including Marques de Riscal Reserva 2021 (`404097`).

## Find +2 wines at a store

1. Filter `data.posts` locally by `points === 2` (price-quality rating).
   `minPoints` did not restrict the results. All five scores appeared.
   Exactly 564 distinct product numbers scored +2. `stars` is separate.
2. Match `alkonumber` as a string against Alko product IDs from
   `search_products` with `storeId`. Keep leading zeros. Follow `hasMore`
   with `offset` until the store results are complete.
3. Compare `vintage` with the Alko vintage. A product number alone cannot
   confirm that the store carries the reviewed year. Report missing or
   different years separately from confirmed matches.

The Viinilehti search was tested directly. The store comparison is a
proposed workflow, not an installed MCP filter.
