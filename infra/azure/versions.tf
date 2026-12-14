terraform {
  required_version = ">= 1.9"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
  }
}

provider "azurerm" {
  features {
    resource_group {
      # `terraform destroy` on Saturday must remove everything, including
      # anything created by hand in the group.
      prevent_deletion_if_contains_resources = false
    }
  }
  subscription_id = var.subscription_id
}
