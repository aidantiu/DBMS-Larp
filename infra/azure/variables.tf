variable "subscription_id" {
  description = "Azure for Students subscription ID (`az account show --query id -o tsv`)."
  type        = string
}

variable "location" {
  description = "Azure region for every resource."
  type        = string
  default     = "eastasia"
}

variable "zone" {
  description = "Availability zone. Premium SSD v2 only attaches to zonal VMs."
  type        = string
  default     = "1"
}

variable "resource_group_name" {
  type    = string
  default = "dbms-capstone"
}

variable "vm_size" {
  description = "ADR-0019: non-burstable 4 vCPU / 16 GB. B-series sizes are not allowed."
  type        = string
  default     = "Standard_D4as_v5"

  validation {
    condition     = !startswith(var.vm_size, "Standard_B")
    error_message = "B-series sizes are burstable and invalid for benchmarking (ADR-0019)."
  }
}

variable "admin_username" {
  type    = string
  default = "azureuser"
}

variable "ssh_public_keys" {
  description = "Break-glass SSH public keys for azureuser (Aidan only). Day-to-day shell access is Aidan's Tailscale SSH."
  type        = list(string)

  validation {
    condition     = length(var.ssh_public_keys) > 0
    error_message = "At least one SSH public key is required."
  }
}

variable "ssh_allowed_cidr" {
  description = "Optional CIDR allowed to reach port 22 over the public IP (for example \"203.0.113.7/32\"). Null keeps SSH Tailscale-only."
  type        = string
  default     = null
}

variable "tailscale_auth_key" {
  description = "Single-use Tailscale auth key, expiring in 1 day. Lands in local state only."
  type        = string
  sensitive   = true
}

variable "data_disk_gb" {
  type    = number
  default = 64
}

variable "data_disk_iops" {
  description = "ADR-0015: the Postgres disk is limited to 3,000 IOPS."
  type        = number
  default     = 3000
}

variable "data_disk_mbps" {
  description = "ADR-0015: the Postgres disk is limited to 125 MB/s."
  type        = number
  default     = 125
}

variable "budget_amount" {
  description = "Monthly budget for the resource group in USD. At 100% actual spend Host A is deallocated."
  type        = number
  default     = 40
}

variable "budget_start_date" {
  description = "First day of the budget's first month, RFC 3339. Must be the first of a month and not in the past month."
  type        = string
  default     = "2026-12-01T00:00:00Z"
}

variable "alert_emails" {
  description = "Addresses that get budget alerts."
  type        = list(string)

  validation {
    condition     = length(var.alert_emails) > 0
    error_message = "At least one alert email is required."
  }
}

variable "automation_location" {
  description = "Region for the spend-cap Automation account. Free Trial and Student subscriptions may only create Automation accounts in eastus, eastus2, westus, northeurope, southeastasia or japanwest."
  type        = string
  default     = "southeastasia"
}
