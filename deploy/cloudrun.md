# Deploying PulseCare to Google Cloud Run

This guide deploys PulseCare as a scale-to-zero demo on **Google Cloud Run** backed by **PostgreSQL** (Cloud SQL or a free Neon/Supabase database), **Secret Manager**, and **Cloud Scheduler**.

> **Portfolio Demo Notice:** Do **not** store real patient health data. Keep `DEMO_MODE=true` for public demos and set a Google Cloud Billing budget alert before exposing the URL.

## 1. Set project variables & enable APIs

```bash
export PROJECT_ID="your-gcp-project-id"
export REGION="asia-south1"
export SERVICE="pulsecare"
export REPO="pulsecare-repo"

gcloud config set project "$PROJECT_ID"
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  cloudscheduler.googleapis.com \
  cloudbuild.googleapis.com
```

## 2. Create Artifact Registry & build the image

```bash
gcloud artifacts repositories create "$REPO" \
  --repository-format=docker \
  --location="$REGION"

gcloud builds submit --tag "$REGION-docker.pkg.dev/$PROJECT_ID/$REPO/$SERVICE:v1.0.0" .
```

## 3. Store secrets in Secret Manager

Generate strong random values with `openssl rand -hex 32`:

```bash
echo -n "postgresql://USER:PASS@HOST:5432/pulsecare?sslmode=require" | gcloud secrets create DATABASE_URL --data-file=-
echo -n "$(openssl rand -hex 32)" | gcloud secrets create JWT_SECRET --data-file=-
echo -n "$(openssl rand -hex 32)" | gcloud secrets create JWT_REFRESH_SECRET --data-file=-
echo -n "$(openssl rand -hex 24)" | gcloud secrets create SUPERADMIN_ACCESS_KEY --data-file=-
echo -n "$(openssl rand -hex 24)" | gcloud secrets create CRON_SECRET --data-file=-
echo -n "$(openssl rand -hex 32)" | gcloud secrets create TOKEN_ENC_KEY --data-file=-
echo -n "REPLACE_WITH_DEMO_PASSWORD" | gcloud secrets create SEED_PASSWORD --data-file=-
# Optional Gemini key:
echo -n "YOUR_GEMINI_API_KEY" | gcloud secrets create GEMINI_API_KEY --data-file=-
```

## 4. Run database migrations & seed once

```bash
# Locally or via a Cloud Run Job pointing at your production DATABASE_URL
DATABASE_URL="..." npx prisma migrate deploy
DATABASE_URL="..." SEED_PASSWORD="..." npx tsx prisma/seed.ts
```

## 5. Deploy to Cloud Run (scale-to-zero)

```bash
gcloud run deploy "$SERVICE" \
  --image="$REGION-docker.pkg.dev/$PROJECT_ID/$REPO/$SERVICE:v1.0.0" \
  --region="$REGION" \
  --platform=managed \
  --allow-unauthenticated \
  --min-instances=0 \
  --max-instances=3 \
  --memory=512Mi \
  --cpu=1 \
  --port=8080 \
  --set-env-vars="NODE_ENV=production,DEMO_MODE=true,CLINIC_TIMEZONE=Asia/Kolkata,TRUST_PROXY=1,COOKIE_SECURE=true,CORS_ORIGINS=https://REPLACE_AFTER_FIRST_DEPLOY" \
  --set-secrets="DATABASE_URL=DATABASE_URL:latest,JWT_SECRET=JWT_SECRET:latest,JWT_REFRESH_SECRET=JWT_REFRESH_SECRET:latest,SUPERADMIN_ACCESS_KEY=SUPERADMIN_ACCESS_KEY:latest,CRON_SECRET=CRON_SECRET:latest,TOKEN_ENC_KEY=TOKEN_ENC_KEY:latest"
```

After the first deploy, update `CORS_ORIGINS` and `CLOUD_SCHEDULER_AUDIENCE` to the assigned `https://...run.app` URL:

```bash
export SERVICE_URL=$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')
gcloud run services update "$SERVICE" \
  --region="$REGION" \
  --update-env-vars="CORS_ORIGINS=$SERVICE_URL,CLOUD_SCHEDULER_AUDIENCE=$SERVICE_URL"
```

## 6. Schedule background worker ticks with Cloud Scheduler

```bash
gcloud scheduler jobs create http pulsecare-worker-tick \
  --location="$REGION" \
  --schedule="*/2 * * * *" \
  --uri="$SERVICE_URL/internal/cron/tick" \
  --http-method=POST \
  --headers="x-cron-secret=YOUR_CRON_SECRET"
```

*(For stronger production auth, pass `--oidc-service-account-email` instead of the static header — `verifyCronAuth` supports both!)*

## 7. Budget alert

In GCP Console → **Billing → Budgets & alerts**, create a small monthly budget (e.g., \$5) with alerts at 50%, 90%, and 100%, and cap your Gemini API quota in Google AI Studio.
