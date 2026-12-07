# Deployment

One container: a Node server that serves the built game under `/minigrid/` and the assistant API under `/minigrid/api/`. It runs behind the host's nginx, which terminates TLS. Nothing is built on the server: CI builds the image, tags it with the commit and pushes it to GHCR; the server only pulls.

## One-time setup on the server

```sh
sudo install -d -o deploy -g deploy /srv/minigrid
```

Copy `.env.example` from this folder to `/srv/minigrid/.env` and fill it in (`chmod 600`). `SESSION_SECRET`: `openssl rand -hex 32`. Use a separate Anthropic API key with a spend limit. Check that `APP_PORT` (default 8090) is free: `ss -ltn | grep 8090`.

The CI public key must be in `/home/deploy/.ssh/authorized_keys` (the same one kiri uses works).

## The host's nginx

The prefix is not stripped: the server expects `/minigrid/`.

```nginx
location = /minigrid { return 301 /minigrid/; }

location /minigrid/ {
    proxy_pass         http://127.0.0.1:8090;
    proxy_http_version 1.1;
    proxy_set_header   Host              $host;
    proxy_set_header   X-Real-IP         $remote_addr;
    proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_read_timeout 15s;
}
```

`X-Real-IP` matters: the rate limit is per client IP.

## GitHub

Repository variables (Settings → Secrets and variables → Actions → Variables): `DEPLOY_HOST`, `DEPLOY_USER` = `deploy`, `DEPLOY_PATH` = `/srv/minigrid`, optional `DEPLOY_HOST_KEY` (the host's line from `ssh-keyscan -t ed25519 <host>`).

Repository secret: `DEPLOY_KEY`, the private half of the CI key.

Until `DEPLOY_HOST` is set, and until the game itself is in the repo, the deploy job is skipped.

The first push creates the `mini-grid` package on GHCR as private. Either make it public (it holds no secrets; the key is in the server's `.env`), or log in once on the server with a token that has `read:packages`.

## By hand, on the server

```sh
cd /srv/minigrid
docker compose pull && docker compose up -d   # deploy whatever TAG says
docker compose logs -f app
sed -i 's/^TAG=.*/TAG=<sha>/' .env && docker compose up -d   # roll back
```
