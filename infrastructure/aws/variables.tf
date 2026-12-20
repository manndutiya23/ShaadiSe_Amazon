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

variable "web_allowed_origins" {
  description = "Exact browser origins allowed to call the API (include the deployed web origin; no wildcard origins)."
  type        = list(string)
  default     = ["http://localhost:5173", "http://127.0.0.1:5173"]

  validation {
    condition = (
      length(var.web_allowed_origins) > 0 &&
      length(distinct(var.web_allowed_origins)) == length(var.web_allowed_origins) &&
      alltrue([
        for origin in var.web_allowed_origins :
        can(regex("^https://[^/]+$", origin)) ||
        can(regex("^http://(localhost|127[.]0[.]0[.]1)(:[0-9]+)?$", origin))
      ])
    )
    error_message = "web_allowed_origins must contain unique exact HTTPS origins (or localhost HTTP origins for development), without paths or wildcards."
  }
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


variable "groq_api_key" {
  description = "Groq API key for server-side AI constraint interpretation. Keep the value in an untracked terraform.tfvars file."
  type        = string
  sensitive   = true
  default     = ""
}

variable "groq_model_id" {
  description = "Groq model used for AI constraint interpretation."
  type        = string
  default     = "openai/gpt-oss-20b"
}
