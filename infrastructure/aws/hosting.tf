# Amplify Hosting for the React web app (apps/web).
#
# Manual-deployment app: the site is built from the repository with
# `npm run build --workspace @shaadise/web` and uploaded as a ZIP
# (see infrastructure/README.md, "Web app hosting"). No Git connection or
# repository token is stored in AWS or in this configuration.
resource "aws_amplify_app" "web" {
  name     = "shaadise-web"
  platform = "WEB"

  # Single-page app: unknown paths without a file extension serve index.html.
  custom_rule {
    source = "</^[^.]+$|\\.(?!(css|gif|ico|jpg|jpeg|js|png|txt|svg|woff|woff2|ttf|map|json|webp|glb|gltf|wasm)$)([^.]+$)/>"
    target = "/index.html"
    status = "200"
  }

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Web-app-hosting"
  }
}

resource "aws_amplify_branch" "web_main" {
  app_id      = aws_amplify_app.web.id
  branch_name = "main"
  stage       = "PRODUCTION"

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
  }
}

locals {
  # Exact HTTPS origin of the deployed web app.
  web_hosted_origin = "https://${aws_amplify_branch.web_main.branch_name}.${aws_amplify_app.web.default_domain}"
  # Browser origins allowed by the API and the application bucket: development origins plus the hosted app.
  web_origins = distinct(concat(var.web_allowed_origins, [local.web_hosted_origin]))
}

output "web_app_url" {
  description = "Deployed web app URL (Amplify Hosting)."
  value       = local.web_hosted_origin
}

output "web_amplify_app_id" {
  description = "Amplify app ID used for manual web deployments."
  value       = aws_amplify_app.web.id
}
