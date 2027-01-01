locals {
  worker_file = "${path.module}/../dist/worker/index.js"
}

# The database and the pictures. Private: only the Worker can read it.
resource "cloudflare_r2_bucket" "db" {
  account_id = var.account_id
  name       = "${var.name}-db"
  location   = var.r2_location

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_workers_script" "app" {
  account_id         = var.account_id
  script_name        = var.name
  main_module        = "index.js"
  content_file       = local.worker_file
  content_sha256     = filesha256(local.worker_file)
  compatibility_date = "2026-08-22"

  assets = {
    directory = "${path.module}/../dist/client"
    config = {
      # The IP firewall is in the Worker, so nothing may be served around it.
      run_worker_first = true
    }
  }

  bindings = [
    { type = "assets", name = "ASSETS" },
    { type = "plain_text", name = "ALLOWED_IPS", text = join(",", concat(var.home_ips, var.extra_ips)) },
    { type = "r2_bucket", name = "BUCKET", bucket_name = cloudflare_r2_bucket.db.name },
    { type = "durable_object_namespace", name = "LIVE", class_name = "Live" },
  ]

  # Creates the object that relays live updates. It stores nothing.
  migrations = {
    new_tag            = "v1"
    new_sqlite_classes = ["Live"]
  }

  observability = {
    enabled = true
  }
}

resource "cloudflare_workers_script_subdomain" "app" {
  account_id       = var.account_id
  script_name      = cloudflare_workers_script.app.script_name
  enabled          = var.custom_domain == null
  previews_enabled = false
}

resource "cloudflare_workers_custom_domain" "app" {
  count      = var.custom_domain == null ? 0 : 1
  account_id = var.account_id
  hostname   = var.custom_domain
  service    = cloudflare_workers_script.app.script_name
}
