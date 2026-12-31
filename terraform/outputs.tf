output "address" {
  description = "Where the board lives."
  value       = var.custom_domain == null ? "https://${var.name}.<your-subdomain>.workers.dev" : "https://${var.custom_domain}"
}

output "allowed" {
  description = "Who can open it."
  value       = concat(var.home_ips, var.extra_ips)
}
