# Skills-Leo-Mql5

MQL5 Agent Skills Collection & MetaTrader 5 Research Automation Platform

## Overview

**Skills-Leo-Mql5** is a consolidated research workspace combining:

- **23 curated MQL5 Agent Skills** from 6 upstream repositories
- **3 Model Context Protocol (MCP) server integrations** for local AI automation
- **Static security audit and integration readiness assessment** for all components

This repository provides tools and workflows for AI agents (Claude, Cursor, and compatible systems) to automate MQL5 development, Expert Advisor (EA) backtesting, and trading strategy research on MetaTrader 5.

### Intended Use

This is a **research automation workspace**, not a production trading platform:

- ✅ Write, compile, and backtest MQL5 code programmatically
- ✅ Automate EA research, optimization, and validation workflows
- ✅ Reference MQL5 documentation and API signatures
- ❌ Live trading or real account connection
- ❌ Guarantee of profitability or edge validation
- ❌ Production-grade infrastructure (local stdio MCP only)

---

## Repository Components

### 1. MQL5 Agent Skills (23 Total)

Curated skills for AI agents working with MQL5 development, backtesting, analysis, and automation.

**Source Repositories:**

| Repository | Skills | Status | Notes |
|---|---:|---|---|
| GeoKFX-MQL5-Snippets | 2 | REJECT | Licensing/provenance blockers |
| hushamQA-mql5-pro-skill | 1 | REVIEW REQUIRED | Comprehensive MQL5 development |
| kecoma1-MQL5-SKILLS | 13 | REVIEW REQUIRED | Trading analysis, automation, tooling |
| ngnawfal-mq5-skills | 1 | ACCEPT | EA expert review and validation |
| ThomasPraun-mql-developer | 1 | MODIFY | Awaiting source modifications |
| ZhijuCen-mql5-skills | 5 | REVIEW REQUIRED | Code review, signals, conversion |

**For complete skill catalog**, see [`SKILL-CATALOG.md`](./SKILL-CATALOG.md).

---

### 2. MCP Integrations (3 Total)

Model Context Protocol servers for local `stdio` deployment with AI agents.

#### metaeditor5-mcp
**Status:** ACCEPT WITH MODIFICATIONS

Enables MQL5 source code authoring, compilation, and backtest execution without GUI interaction.

- Write, read, list, delete `.mq5`, `.mqh`, `.mqproj`, `.set` files
- Compile via `MetaEditor64.exe /compile`
- Run Strategy Tester via `terminal64.exe /config`
- Path sandbox: only accepts paths relative to MQL5 tree (rejects `..` traversal)

**Pre-Integration Actions:**
- Fix D-01: Pin dependency versions in package.json

**For details**, see [`integrations/metaeditor5-mcp/README.md`](./integrations/metaeditor5-mcp/README.md).

#### metatrader5-mcp
**Status:** ACCEPT FOR LOCAL OPENCODE INTEGRATION

Automates EA research workflow: source management, compilation, backtesting, optimization, and experiment tracking.

- EA source and `.set` file management
- Structured optimization and walk-forward validation
- Experiment registry with performance comparison and lineage tracking
- Normalized backtest report parsing (HTML/XML → structured metrics)

**Risk Acceptance:**
- **S-03 (Confirmed conditional security vulnerability):** Symlink-following file write boundary bypass. Requires attacker to have filesystem write access to workspace AND ability to create symlinks. Not exploitable through MCP protocol arguments alone.
- **Deployment assumption:** Workspace is single-user, trusted; write access restricted to local user only.
- **If workspace is shared with untrusted users:** This acceptance does not apply without additional symlink-detection mitigations.

**Pre-Integration Actions:**
- None (conditional acceptance with risk noted above)

**For details**, see [`integrations/metatrader5-mcp/README.md`](./integrations/metatrader5-mcp/README.md).

#### mql5-docs-mcp
**Status:** ACCEPT WITH MODIFICATIONS

Provides real-time lookup of MQL5 function signatures and error code meanings via dataset queries.

- Function signature lookup with flexible query matching (handles spaces, underscores, call syntax)
- Error code explanation (trade retcodes, runtime errors)
- Coverage: 400+ functions (203 signatures missing from dataset limitation)

**Pre-Integration Actions:**
- Fix D-01: Pin GitHub Actions tags to commit SHA (currently uses @v7)
- Fix D-02: Pin npm dependency versions

**Caveat:** Original D-01/D-02 ID mapping in findings register is unresolved; see [`AUDIT-CHECKPOINT.md`](./AUDIT-CHECKPOINT.md) for details.

**For details**, see [`integrations/mql5-docs-mcp/README.md`](./integrations/mql5-docs-mcp/README.md).

---

## Repository Structure

```
Skills-Leo-Mql5/
├── integrations/                      # MCP server implementations
│   ├── metaeditor5-mcp/
│   │   ├── src/                       # TypeScript source
│   │   ├── package.json
│   │   └── README.md
│   ├── metatrader5-mcp/
│   │   ├── src/
│   │   ├── package.json
│   │   └── README.md
│   └── mql5-docs-mcp/
│       ├── src/
│       ├── data/                      # MQL5 API dataset
│       ├── package.json
│       └── README.md
│
├── upstream/                          # Upstream skill repositories
│   ├── GeoKFX-MQL5-Snippets/
│   ├── hushamQA-mql5-pro-skill/
│   ├── kecoma1-MQL5-SKILLS/
│   ├── ngnawfal-mq5-skills/
│   ├── ThomasPraun-mql-developer/
│   └── ZhijuCen-mql5-skills/
│
├── AUDIT-CHECKPOINT.md                # Consolidated audit findings (23 documented IDs, 21 active)
├── AUDIT-INVENTORY.txt                # Skill repository inventory
├── SKILL-CATALOG.md                   # Complete skill roster with descriptions
├── SKILL-DESCRIPTION-SUMMARY.txt      # Brief skill descriptions
├── SKILL-SUMMARY.txt                  # Skill name and repository mapping
├── SOURCES.md                         # Source repositories with commit identifiers
└── README.md                          # This file
```

### Key Documentation

- **[AUDIT-CHECKPOINT.md](./AUDIT-CHECKPOINT.md)** — Static audit findings (23 documented IDs), verification status (5 confirmed, 1 partial, 15 unverified), integration decisions, and risk assessment
- **[SKILL-CATALOG.md](./SKILL-CATALOG.md)** — Complete roster of 23 MQL5 skills with descriptions and paths
- **[SOURCES.md](./SOURCES.md)** — Upstream repositories, origins, and commit identifiers
- **[AUDIT-INVENTORY.txt](./AUDIT-INVENTORY.txt)** — Structured inventory of skills by repository

---

## Integration Status Summary

| Component | Status | Pre-Integration Action | Risk Acceptance |
|---|---|---|---|
| **ngnawfal-mq5-skills** | ✅ ACCEPT | None | N/A |
| **metaeditor5-mcp** | ⚠️ ACCEPT WITH MODIFICATIONS | Fix D-01 (pin dependencies) | None |
| **metatrader5-mcp** | ✅ ACCEPT FOR LOCAL OPENCODE | None | S-03 conditional (workspace assumed trusted) |
| **mql5-docs-mcp** | ⚠️ ACCEPT WITH MODIFICATIONS | Fix D-01, D-02 (pin actions, npm) | None |
| **GeoKFX-MQL5-Snippets** | ❌ REJECT | N/A | N/A |
| **hushamQA-mql5-pro-skill** | ⏳ REVIEW REQUIRED | Pending review | N/A |
| **kecoma1-MQL5-SKILLS** | ⏳ REVIEW REQUIRED | Pending review | N/A |
| **ThomasPraun-mql-developer** | ⏳ MODIFY | Pending source modifications | N/A |
| **ZhijuCen-mql5-skills** | ⏳ REVIEW REQUIRED | Pending review | N/A |

**For detailed findings and remediation guidance**, see [`AUDIT-CHECKPOINT.md`](./AUDIT-CHECKPOINT.md).

---

## Security & Audit Summary

### Audit Scope

A static, read-only security and quality audit was conducted on:
- 23 MQL5 skills across 6 upstream repositories
- 3 MCP server integrations

### Findings Overview

| Metric | Value |
|---|---|
| **Documented Finding IDs** | 23 total; 21 active findings (1 withdrawn, 1 non-issue) |
| **Verified Findings** | 5 confirmed + 1 partially verified = 6 total |
| **Unverified Findings** | 15 (evidence gaps, subjective claims, unverified assertions) |
| **Confirmed Security Vulnerabilities** | 1 (S-03: conditional symlink-following write boundary) |
| **Dependency/Supply-Chain Concerns** | 4 (caret version ranges; lockfile behavior unverified) |
| **Information Disclosure Concerns** | 1 (absolute paths in error messages; context-dependent) |
| **Deployment Concerns** | 2 (configuration/trust boundary issues) |
| **Operational Concerns** | 2 (acceptable limitations for research automation) |
| **Quality & Licensing Concerns** | 5 (mql5-docs-mcp: Q-01 regression testing, Q-02 scraper brittleness, Q-03 error handling, L-02 documentation provenance, L-03 dataset provenance undocumented) |

### Key Vulnerability: S-03 (metatrader5-mcp)

**Finding:** Symlink-following file write boundary bypass

**Status:** CONFIRMED but unmitigated

**Exploitation Requirements:**
1. Attacker must have filesystem write access to workspace
2. Attacker must create or control symlink inside workspace pointing outside boundary
3. Not exploitable through MCP protocol arguments alone

**Deployment Assumptions:**
- Workspace is single-user, locally controlled
- Write access is restricted to the user running OpenCode
- No untrusted users have filesystem access to workspace

**Decision:**
- Acceptance is **contingent on the assumptions above**
- If workspace is shared with untrusted users, this acceptance does not apply without additional mitigations (e.g., symlink detection via `fs.lstat().isSymbolicLink()`)

### Audit Limitations

- **Static/Read-only audit:** No code execution, compilation, or runtime verification performed
- **Unverified findings:** 15 of 21 active findings have evidence gaps or require runtime testing
- **Evidence sourcing:** Consolidated from conversation audit history; original audit reports not in repository
- **Verification levels:** metaeditor5-mcp and mql5-docs-mcp findings derived from conversation context; metatrader5-mcp findings verified against source code
- **No guarantee of absolute security:** Audit is a static reference point, not comprehensive security assurance

**For complete audit findings and verification status**, see [`AUDIT-CHECKPOINT.md`](./AUDIT-CHECKPOINT.md).

---

## Prerequisites

### System Requirements

- **Operating System:** Windows (MetaTrader 5 is Windows-only)
- **MetaTrader 5:** Installed with Strategy Tester and historical data for symbols you want to test
- **Node.js:** 22+ (for MCP servers)

### Per-MCP Requirements

**metaeditor5-mcp:**
- MetaTrader 5 installed
- MetaEditor64.exe and terminal64.exe accessible
- Node.js 18+

**metatrader5-mcp:**
- MetaTrader 5 installed
- Strategy Tester environment configured
- Node.js 22+

**mql5-docs-mcp:**
- Node.js 22+
- (No MetaTrader 5 required; uses offline MQL5 API dataset)

### Installation Instructions

For MCP server setup and configuration, refer to individual README files:
- [`integrations/metaeditor5-mcp/README.md`](./integrations/metaeditor5-mcp/README.md#setup)
- [`integrations/metatrader5-mcp/README.md`](./integrations/metatrader5-mcp/README.md#requirements)
- [`integrations/mql5-docs-mcp/README.md`](./integrations/mql5-docs-mcp/README.md)

---

## Documentation

### Main Documentation

- **[AUDIT-CHECKPOINT.md](./AUDIT-CHECKPOINT.md)** — Consolidated audit findings (23 documented IDs), verification status, security vulnerabilities, and integration decisions for all skills and MCP integrations
- **[SKILL-CATALOG.md](./SKILL-CATALOG.md)** — Complete roster of 23 MQL5 skills with descriptions, repository origins, and paths
- **[SOURCES.md](./SOURCES.md)** — Source repository registry with GitHub origins and commit identifiers
- **[AUDIT-INVENTORY.txt](./AUDIT-INVENTORY.txt)** — Skill inventory organized by upstream repository

### MCP Integration Documentation

- **[integrations/metaeditor5-mcp/README.md](./integrations/metaeditor5-mcp/README.md)** — Setup, usage, and API reference for metaeditor5-mcp
- **[integrations/metatrader5-mcp/README.md](./integrations/metatrader5-mcp/README.md)** — Setup, usage, and API reference for metatrader5-mcp (includes Chinese translation)
- **[integrations/mql5-docs-mcp/README.md](./integrations/mql5-docs-mcp/README.md)** — Setup, usage, and dataset coverage for mql5-docs-mcp

---

## What This Repository Does NOT Provide

- ❌ **Live trading or account connection:** All backtests are closed historical simulations; live deployment is manual
- ❌ **Arbitrary filesystem access:** metaeditor5-mcp restricts paths to MQL5 tree and rejects `..` traversal; metatrader5-mcp enforces resolve-inside-root boundary. However, metatrader5-mcp S-03 (confirmed, unmitigated) permits symlink-following write-boundary bypass if attacker has workspace write access and can create/control symlinks — see Security & Audit Summary
- ❌ **Production-grade infrastructure:** MCP servers are local stdio only; not designed for network deployment
- ❌ **Guarantee of trading profitability:** Audit assesses code quality and security, not trading edge or performance
- ❌ **Complete MQL5 API reference:** mql5-docs-mcp covers 400+ functions but is missing 203/517 documented signatures (dataset limitation)
- ❌ **Fully secure or vulnerability-free:** S-03 is a confirmed but unmitigated vulnerability under certain conditions

---

## Limitations & Disclaimers

### Audit Scope Limitations

This is a **static, read-only audit** that does not:
- Execute code or run automated tests
- Validate runtime behavior or performance
- Guarantee comprehensive code coverage
- Verify supply-chain security of dependencies beyond version range analysis
- Confirm trading strategy viability or profitability

### Risk Disclaimer

- **S-03 (metatrader5-mcp):** Confirmed security vulnerability with conditional exploitation requirements. Acceptance assumes single-user, trusted workspace. Not recommended for shared or untrusted environments without additional mitigations.
- **Dependency concerns (D-01, D-02, D-04):** Version ranges and lockfile-respecting installation behavior unverified. Caret ranges allow minor/patch updates only (not major versions by default), but install behavior must be verified per deployment.
- **Unverified findings (15/21):** Evidence gaps prevent independent verification for many findings. Do not assume these are non-issues; they represent areas requiring additional investigation.

### No Warranty

This repository and its components are provided **as-is** for research and automation purposes. No warranty of security, functionality, or profitability is implied. Users assume full responsibility for:
- Validating trading strategies before live deployment
- Verifying MCP server behavior in their environment
- Assessing security implications for their use case
- Monitoring and maintaining their MetaTrader 5 installation

---

## Sources & Attribution

All upstream repositories and their integration status are documented in [`SOURCES.md`](./SOURCES.md), which includes:
- GitHub repository origins
- Commit identifiers for reproducibility
- Integration audit decisions

Thank you to all upstream contributors whose work forms the foundation of this collection.

---

## Questions & Support

For questions about specific components, refer to:
- **MCP integration setup:** Individual MCP README files in [`integrations/`](./integrations/)
- **Audit findings:** [`AUDIT-CHECKPOINT.md`](./AUDIT-CHECKPOINT.md)
- **Skill details:** [`SKILL-CATALOG.md`](./SKILL-CATALOG.md)
- **Source information:** [`SOURCES.md`](./SOURCES.md)

---

**Last Updated:** 2027-01-01

**Audit Status:** Consolidated from static security review; see [`AUDIT-CHECKPOINT.md`](./AUDIT-CHECKPOINT.md) for details.
