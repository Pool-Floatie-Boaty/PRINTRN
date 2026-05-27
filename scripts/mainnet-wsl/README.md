# `mainnet-wsl` — same numbered steps as `devnet-wsl`

## Canonical mainnet merkle tree (PRINTRN badges)

`39KMRcWe9VdcJAXAbYPWLX2fNjxEozqsH6smXsWZVzim`

Put that in `api/.env` as `NFT_MERKLE_TREE="..."`, or run step **04** with `MERKLE_TREE` set to that value. Only run **03** if you deliberately want a **new** tree (new address, new rent).

| # | Devnet script | Mainnet script |
|---|----------------|-----------------|
| 00 | `devnet-wsl/00-wsl-prep.sh` | `mainnet-wsl/00-wsl-prep.sh` |
| 01 | `01-verify-env.sh` | `01-verify-env.sh` |
| 02 | `02-check-mint-authority-**devnet**-sol.sh` | `02-check-mint-authority-**mainnet**-sol.sh` |
| 03 | `03-create-merkle-tree.sh` | `03-create-merkle-tree.sh` |
| 04 | `04-set-merkle-tree-in-env.sh` | `04-set-merkle-tree-in-env.sh` |
| 05 | `05-query-last-generation.sh` | `05-query-last-generation.sh` |
| 06 | `06-helius-get-asset.sh` | `06-helius-get-asset.sh` |

Same order: `bash 00-wsl-prep.sh` → `01` … `06`. **`api/.env` must have `NFT_NETWORK=mainnet-beta`** before `02`–`04` on mainnet.
