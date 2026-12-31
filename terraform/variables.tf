variable "account_id" {
  description = "Cloudflare account ID."
  type        = string
}

variable "name" {
  description = "Worker name. Also the first part of the workers.dev address."
  type        = string
  default     = "projects"
}

variable "home_ips" {
  description = "Addresses allowed to open the board. Written by scripts/allow-my-ip.sh."
  type        = list(string)

  validation {
    condition     = length(var.home_ips) > 0 && alltrue([for ip in var.home_ips : can(cidrhost(ip, 0))])
    error_message = "Give at least one address, each in CIDR form, such as 203.0.113.7/32."
  }
  validation {
    condition     = alltrue([for ip in var.home_ips : tonumber(split("/", ip)[1]) >= (strcontains(ip, ":") ? 48 : 24)])
    error_message = "That range is too wide for a home connection. Use /24 or narrower for IPv4, /48 or narrower for IPv6."
  }
}

variable "extra_ips" {
  description = "More addresses to allow, such as a second home or a VPN, in CIDR form."
  type        = list(string)
  default     = []
}

variable "r2_location" {
  description = "Where to keep the data: weur, eeur, enam, wnam, apac or oc. Only applies when the bucket is first created."
  type        = string
  default     = "weur"
}

variable "custom_domain" {
  description = "Optional hostname on a zone in this account, such as projects.example.com."
  type        = string
  default     = null
}
