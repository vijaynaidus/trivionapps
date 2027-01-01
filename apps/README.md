# Apps hosted on Cloudflare from this repository

Each folder is its own Cloudflare Worker. Cloudflare builds a folder when files in it change
(Worker settings: root directory `apps/<name>`, build command empty, deploy command `npx wrangler deploy`).

| Folder | Address | Notes |
|---|---|---|
| vaultdb | dbvault.trivionapps.com | Moved from ChatGPT hosting on 1 Jan 2027. Built bundle from the last ChatGPT version; creates its own tables. |
| cinemagic | cinemagic.trivionapps.com | Moved from ChatGPT hosting on 1 Jan 2027. Built output of the last ChatGPT version (Codex "cinemagic-public", 30 Aug 2026); no database. |
