variable "expected_aws_account_id" {
  description = "12-digit AWS account ID Terraform is allowed to manage."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.expected_aws_account_id))
    error_message = "expected_aws_account_id must be exactly 12 digits."
  }
}

variable "aws_region" {
  description = "AWS region for ShaadiSe."
  type        = string
  default     = "ap-south-1"
}

variable "optimizer_function_name" {
  description = "Existing optimizer Lambda function to inspect."
  type        = string
  default     = "shaadise-optimizer"
}

variable "optimizer_role_name" {
  description = "Existing optimizer Lambda execution role to adopt."
  type        = string
  default     = "shaadise-optimizer-lambda-role"
}

variable "optimizer_log_group_name" {
  description = "Existing optimizer Lambda CloudWatch log group to adopt."
  type        = string
  default     = "/aws/lambda/shaadise-optimizer"
}
