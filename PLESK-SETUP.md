# Plesk: automatic Node.js setup and deployment

This repository includes an idempotent bootstrap script exposed as the Plesk **Run Script** action `plesk:setup`. It prepares the application and private storage in one run; subsequent Git deployments can use the same action as their post-deploy command.

## One-time Plesk prerequisites

The Plesk server must have its Node.js support/Passenger component available and a Node.js runtime **20.6 or newer** (Node 22 LTS is recommended). If Node.js support is absent, a Plesk server administrator must enable it in **Tools & Settings → Updates → Add/Remove Components**. This is a server-wide privileged installation, so an application script cannot safely install it from an unprivileged website account.

In **Websites & Domains → Git**, deploy this repository into the domain's application directory (the examples below use `httpdocs`). Then set **Websites & Domains → Node.js** once:

| Plesk setting | Value |
| --- | --- |
| Application Root | Repository root, e.g. `httpdocs` |
| Document Root | `httpdocs/public` |
| Application Startup File | `server.js` |
| Application Mode | `Production` |
| Node.js version | `20.6+`; prefer the newest Node 22 LTS offered by the host |

Use paths relative to the domain's home directory. Keep the application root outside the Document Root by using the checked-in `public/` subdirectory as the Document Root. The server itself serves the site's HTML, CSS, JavaScript and APIs; `public/` should remain empty except for the repository placeholder. This prevents `.env`, application source and private storage from being web files.

## First-run button

Open **Websites & Domains → Node.js → Run Script**, choose **`plesk:setup`**, and click **Run**. The script automatically:

- checks the Node.js version and repository layout;
- runs `npm ci` (the app currently has no third-party runtime dependencies);
- creates a production `.env` with strong random `ADMIN_PASSWORD` and `APP_SECRET` if missing or still example placeholders, without replacing valid existing secrets;
- sets `HOST=0.0.0.0` and the default `BASE_PATH=/ai` when not already configured;
- creates a persistent private `DATA_DIR` under the Plesk subscription home by default, plus the upload directory, with owner-only permissions; if `.env` still points to `./data` and that folder is empty or missing, it switches to the private directory. Existing non-empty data locations are preserved, but setup refuses any location inside the public Document Root;
- ensures private data is not placed under the public Document Root; and
- writes Passenger's `tmp/restart.txt` signal.

The app loads `.env` itself when Plesk starts `server.js`; Plesk Environment Variables take precedence. The generated `.env` is owner-readable only (`0600`). If a first admin password was generated, the script prints the path to a one-time credential file in the private data directory. Retrieve it through a trusted Plesk account, save the password in a password manager, sign in at `/ai/admin/`, then delete that credential file. The `APP_SECRET` is never printed. Re-running setup preserves valid passwords, secrets and data.

After the run, verify `https://your-domain/ai/api/health` and open `https://your-domain/ai/`. If Passenger does not reload automatically, use Plesk's **Restart App** once. Configure HTTPS in Plesk after the domain's DNS points at this server; certificate issuance depends on that domain validation and is intentionally not attempted without the hostname and server authorization.

## One-click updates

In Plesk **Git → Additional deployment actions**, set:

```sh
bash scripts/plesk-deploy.sh
```

The hook locates a compatible Node/npm runtime from the Plesk paths if the Git shell has not already added it to `PATH`, then runs `npm run plesk:setup`. After this one-time hook is saved, a single **Deploy** click pulls the repository, installs the locked dependencies, keeps existing production secrets/data, and requests a Passenger restart. Do not point the Document Root at the repository root, and do not commit `.env`, `data/`, or the generated private credential file.

## Troubleshooting

- **`Node.js 20.6 or newer is required`:** select a supported Node runtime in the Plesk Node.js page, then rerun `plesk:setup`.
- **Application exits on startup:** check that Plesk Startup File is `server.js`, Application Mode is Production, and the Plesk process user can read the repository and write the private `DATA_DIR` and `tmp/` directory.
- **Admin login does not work:** retrieve the one-time credential file if setup generated one; otherwise the existing `ADMIN_PASSWORD` was preserved. Plesk variables override `.env` values.
- **Wrong URL prefix:** the default is `/ai`. To host at the domain root, set `BASE_PATH=/` in Plesk Environment Variables or `.env`, then restart the app.

The bootstrap is application-level and safe to rerun. Installing Plesk's Node.js/Passenger component and issuing a TLS certificate remain Plesk administrator operations; this project does not have access to the user's Plesk server or domain DNS.
