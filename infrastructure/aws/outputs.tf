output "aws_account_id" {
  description = "AWS account selected by the configured profile."
  value       = data.aws_caller_identity.current.account_id
}

output "aws_region" {
  description = "AWS region selected for ShaadiSe."
  value       = var.aws_region
}

output "optimizer_function_arn" {
  description = "ARN of the existing optimizer Lambda function."
  value       = data.aws_lambda_function.optimizer.arn
}

output "optimizer_runtime" {
  description = "Runtime configured on the existing optimizer Lambda function."
  value       = data.aws_lambda_function.optimizer.runtime
}

output "optimizer_memory_mb" {
  description = "Memory configured on the existing optimizer Lambda function."
  value       = data.aws_lambda_function.optimizer.memory_size
}

output "application_bucket_name" {
  description = "Private S3 bucket for event uploads, snapshots and exports."
  value       = aws_s3_bucket.application.bucket
}

output "application_bucket_arn" {
  description = "ARN of the private application S3 bucket."
  value       = aws_s3_bucket.application.arn
}

output "terraform_state_bucket_name" {
  description = "Protected S3 bucket intended for Terraform remote state."
  value       = aws_s3_bucket.terraform_state.bucket
}

output "terraform_state_bucket_arn" {
  description = "ARN of the protected Terraform state bucket."
  value       = aws_s3_bucket.terraform_state.arn
}
