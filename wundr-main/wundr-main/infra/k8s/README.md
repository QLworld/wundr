# Kubernetes Secrets — SealedSecrets Bootstrap

Secrets are managed via [Bitnami SealedSecrets](https://github.com/bitnami-labs/sealed-secrets).
Sealed manifests (`secrets.yaml`) are safe to commit. Plaintext files must never be committed.

## Required Environment Variables

| Variable | Description |
|---|---|
| `JWT_SECRET` | HS256 signing secret — minimum 32 random bytes |
| `DATABASE_URL` | PostgreSQL connection string (`postgres://user:pass@host:5432/db`) |
| `REDIS_URL` | Redis connection string (`redis://host:6379`) |
| `METRICS_TOKEN` | Bearer token for `GET /metrics` in production |
| `EMAIL_SMTP_URL` | SMTP connection URL for transactional email (e.g. `smtp://user:pass@host:587`) |
| `EMAIL_FROM` | From address for outbound email (e.g. `noreply@example.com`) |

## Bootstrap Steps

### 1. Install kubeseal CLI

```bash
# macOS
brew install kubeseal

# Linux
wget https://github.com/bitnami-labs/sealed-secrets/releases/latest/download/kubeseal-linux-amd64 -O kubeseal
chmod +x kubeseal && sudo mv kubeseal /usr/local/bin/
```

### 2. Fetch the cluster public key

```bash
kubeseal --fetch-cert --controller-name=sealed-secrets-controller --controller-namespace=kube-system > pub-cert.pem
```

### 3. Create a plaintext secrets file (never commit this)

```bash
cat > secrets.plaintext.yaml <<EOF
apiVersion: v1
kind: Secret
metadata:
  name: wundr-api-secrets
  namespace: default
type: Opaque
stringData:
  JWT_SECRET: "your-secret-here"
  DATABASE_URL: "postgres://..."
  REDIS_URL: "redis://..."
  METRICS_TOKEN: "your-metrics-token"
  EMAIL_SMTP_URL: "smtp://..."
  EMAIL_FROM: "noreply@yourdomain.com"
EOF
```

### 4. Seal the secret

```bash
kubeseal --format yaml --cert pub-cert.pem < secrets.plaintext.yaml > base/secrets.yaml
```

### 5. Commit the sealed manifest

```bash
git add infra/k8s/base/secrets.yaml
git commit -m "chore: update sealed secrets"
```

`secrets.plaintext.yaml` is gitignored — never commit it.

## Rotating Secrets

Re-create the plaintext file with new values, re-seal, and commit the updated `secrets.yaml`.
The SealedSecrets controller will automatically update the underlying Kubernetes Secret.
