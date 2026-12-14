output "public_ip" {
  description = "Only for break-glass SSH when ssh_allowed_cidr is set; normal access is `ssh azureuser@host-a` over Tailscale."
  value       = azurerm_public_ip.host_a.ip_address
}

output "vm_size" {
  value = azurerm_linux_virtual_machine.host_a.size
}

output "budget" {
  value = "${var.budget_amount} USD/month on ${azurerm_resource_group.this.name}; alerts at 25/50/75%, forecast 100%; Host A deallocated at 100% actual"
}
