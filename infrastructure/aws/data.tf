resource "aws_dynamodb_table" "application" {
  name         = "shaadise-app-data-${data.aws_caller_identity.current.account_id}-${var.aws_region}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  attribute {
    name = "GSI1PK"
    type = "S"
  }

  attribute {
    name = "GSI1SK"
    type = "S"
  }

  global_secondary_index {
    name            = "GSI1"
    hash_key        = "GSI1PK"
    range_key       = "GSI1SK"
    projection_type = "KEYS_ONLY"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  point_in_time_recovery {
    enabled                 = true
    recovery_period_in_days = 7
  }

  deletion_protection_enabled = true

  server_side_encryption {
    enabled = true
  }

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Event-scoped-application-data"
  }
}
