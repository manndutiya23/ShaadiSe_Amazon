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

output "application_table_name" {
  description = "DynamoDB table holding canonical event-scoped application data."
  value       = aws_dynamodb_table.application.name
}

output "application_table_arn" {
  description = "ARN of the canonical application DynamoDB table."
  value       = aws_dynamodb_table.application.arn
}

output "cognito_user_pool_id" {
  description = "Cognito User Pool ID for owner and coordinator sign-in."
  value       = aws_cognito_user_pool.owners.id
}

output "cognito_user_pool_client_id" {
  description = "Public Cognito app client ID for the browser."
  value       = aws_cognito_user_pool_client.web.id
}

output "cognito_issuer" {
  description = "JWT issuer URL configured on the HTTP API authorizer."
  value       = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.owners.id}"
}

output "api_base_url" {
  description = "HTTPS endpoint for the deployed Hono API."
  value       = aws_apigatewayv2_api.http.api_endpoint
}

output "api_lambda_arn" {
  description = "ARN of the Node.js application API Lambda."
  value       = aws_lambda_function.api.arn
}

output "optimization_state_machine_arn" {
  description = "ARN of the Standard Step Functions optimizer execution workflow."
  value       = aws_sfn_state_machine.optimization.arn
}

output "optimization_state_machine_name" {
  description = "Name of the Standard Step Functions optimizer execution workflow."
  value       = aws_sfn_state_machine.optimization.name
}
