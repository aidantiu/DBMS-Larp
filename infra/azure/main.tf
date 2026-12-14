locals {
  tags = {
    project = "dbms-capstone"
    owner   = "aidan"
  }
}

resource "azurerm_resource_group" "this" {
  name     = var.resource_group_name
  location = var.location
  tags     = local.tags
}

# --- Network -----------------------------------------------------------------

resource "azurerm_virtual_network" "this" {
  name                = "dbms-vnet"
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  address_space       = ["10.20.0.0/16"]
  tags                = local.tags
}

resource "azurerm_subnet" "host_a" {
  name                 = "host-a"
  resource_group_name  = azurerm_resource_group.this.name
  virtual_network_name = azurerm_virtual_network.this.name
  address_prefixes     = ["10.20.1.0/24"]
}

# No inbound TCP from the internet: SSH, Prometheus scrapes and the API all go
# over Tailscale. UDP 41641 lets Tailscale build a direct (non-relayed) path.
resource "azurerm_network_security_group" "host_a" {
  name                = "host-a-nsg"
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  tags                = local.tags

  security_rule {
    name                       = "tailscale-direct"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Udp"
    source_port_range          = "*"
    destination_port_range     = "41641"
    source_address_prefix      = "Internet"
    destination_address_prefix = "*"
  }

  dynamic "security_rule" {
    for_each = var.ssh_allowed_cidr == null ? [] : [var.ssh_allowed_cidr]
    content {
      name                       = "ssh-break-glass"
      priority                   = 110
      direction                  = "Inbound"
      access                     = "Allow"
      protocol                   = "Tcp"
      source_port_range          = "*"
      destination_port_range     = "22"
      source_address_prefix      = security_rule.value
      destination_address_prefix = "*"
    }
  }
}

resource "azurerm_subnet_network_security_group_association" "host_a" {
  subnet_id                 = azurerm_subnet.host_a.id
  network_security_group_id = azurerm_network_security_group.host_a.id
}

# Outbound internet (apt, Docker Hub, Tailscale) and Tailscale direct paths.
resource "azurerm_public_ip" "host_a" {
  name                = "host-a-ip"
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  allocation_method   = "Static"
  sku                 = "Standard"
  zones               = [var.zone]
  tags                = local.tags
}

resource "azurerm_network_interface" "host_a" {
  name                = "host-a-nic"
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  tags                = local.tags

  ip_configuration {
    name                          = "primary"
    subnet_id                     = azurerm_subnet.host_a.id
    private_ip_address_allocation = "Dynamic"
    public_ip_address_id          = azurerm_public_ip.host_a.id
  }
}

# --- Host A ------------------------------------------------------------------

resource "azurerm_linux_virtual_machine" "host_a" {
  name                  = "host-a"
  location              = azurerm_resource_group.this.location
  resource_group_name   = azurerm_resource_group.this.name
  size                  = var.vm_size
  zone                  = var.zone
  admin_username        = var.admin_username
  network_interface_ids = [azurerm_network_interface.host_a.id]
  tags                  = local.tags

  disable_password_authentication = true

  dynamic "admin_ssh_key" {
    for_each = var.ssh_public_keys
    content {
      username   = var.admin_username
      public_key = admin_ssh_key.value
    }
  }

  os_disk {
    name                 = "host-a-os"
    caching              = "ReadWrite"
    storage_account_type = "StandardSSD_LRS"
    disk_size_gb         = 64
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }

  custom_data = base64encode(templatefile("${path.module}/cloud-init.yaml.tftpl", {
    tailscale_auth_key = var.tailscale_auth_key
    admin_username     = var.admin_username
  }))

  lifecycle {
    # The auth key is single-use; rotating it must not rebuild the VM.
    ignore_changes = [custom_data]
  }
}

# ADR-0015: the disk itself enforces 3,000 IOPS and 125 MB/s, so Docker
# blkio limits are not needed.
resource "azurerm_managed_disk" "pgdata" {
  name                 = "host-a-pgdata"
  location             = azurerm_resource_group.this.location
  resource_group_name  = azurerm_resource_group.this.name
  zone                 = var.zone
  storage_account_type = "PremiumV2_LRS"
  create_option        = "Empty"
  disk_size_gb         = var.data_disk_gb
  disk_iops_read_write = var.data_disk_iops
  disk_mbps_read_write = var.data_disk_mbps
  logical_sector_size  = 4096
  tags                 = local.tags
}

resource "azurerm_virtual_machine_data_disk_attachment" "pgdata" {
  managed_disk_id    = azurerm_managed_disk.pgdata.id
  virtual_machine_id = azurerm_linux_virtual_machine.host_a.id
  lun                = 0
  caching            = "None" # Premium SSD v2 supports no host caching
}
