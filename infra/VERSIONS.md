# Pinned Infrastructure & Toolchain Versions

| Component                                    | Version / Tag                                      | Reason                                                                                                                   |
| -------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Flagsmith API + Frontend + Task Processor    | `docker.flagsmith.com/flagsmith/flagsmith:2.295.2` | Latest stable release at hackathon start (2026-11-23; registry tags omit `v`), pinned to avoid drifting `:latest` images |
| PostgreSQL (Flagsmith + Analytics Warehouse) | `postgres:15.5-alpine`                             | Matches Flagsmith upstream `docker-compose.yml`                                                                          |
| Flagsmith CLI                                | `v2.0.0`                                           | Go CLI v2 (`evaluate --identity --json`, `api`)                                                                          |
| Node.js                                      | `v22.15.1` (target >= 20)                          | Native ESM/fetch, Playwright & ts-morph compatibility                                                                    |
| pnpm                                         | `10.20.0` (target >= 9)                            | Fast monorepo workspaces                                                                                                 |
| `@flagsmith/flagsmith` (demo & fixtures)     | `>= 12.4.0`                                        | Includes `getExperimentFlag`, `trackExposureEvent`, `useExperiment`, `flushEvents`                                       |
