# Apps hosted on Cloudflare from this repository

Each folder is its own Cloudflare Worker. Cloudflare builds a folder when files in it change
(Worker settings: root directory `apps/<name>`, build command empty, deploy command `npx wrangler deploy`).

| Folder | Address | Notes |
|---|---|---|
| cinemagic | cinemagic.trivionapps.com | Moved from ChatGPT hosting on 1 Jan 2027. Built output of the last ChatGPT version (Codex "cinemagic-public", 30 Aug 2026); no database. |

VaultDB (dbvault.trivionapps.com) is no longer built from here. Since 2 Jan 2027 it is deployed from its own repository, vijaynaidus/valutdb (`npm run deploy:worker`), which stores every table as a real D1 table.
