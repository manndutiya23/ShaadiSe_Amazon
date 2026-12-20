import { CognitoIdentityProviderClient, AdminCreateUserCommand, AdminGetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";

export type AwsMemberIdentity = { sub: string; email: string; created: boolean };
export type AwsMemberDependencies = {
  getItem<T>(PK: string, SK: string): Promise<T | null>;
  queryEventMembers(eventId: string): Promise<Array<Record<string, unknown>>>;
  queryUserMembershipKeys(cognitoSub: string): Promise<Array<{ PK: string; SK: string }>>;
  putMembership(item: Record<string, unknown>, expectedUpdatedAt?: string): Promise<boolean>;
  createOrGetCognitoUser(email: string): Promise<AwsMemberIdentity>;
};
function isConditionalFailure(error: unknown): boolean { return error instanceof Error && error.name === "ConditionalCheckFailedException"; }
function attr(attrs: Array<{ Name?: string; Value?: string }> | undefined, name: string): string | undefined {
  return attrs?.find((entry) => entry.Name === name)?.Value;
}
function identity(attrs: Array<{ Name?: string; Value?: string }> | undefined, created: boolean, enabled: boolean): AwsMemberIdentity {
  const sub=attr(attrs,"sub"), email=attr(attrs,"email");
  if(!sub||!email)throw new Error("COGNITO_USER_ATTRIBUTES_INCOMPLETE");
  if(!enabled)throw new Error("COGNITO_USER_DISABLED");
  if(attr(attrs,"email_verified")!=="true")throw new Error("COGNITO_EMAIL_NOT_VERIFIED");
  return {sub,email:email.toLowerCase(),created};
}
export function createAwsMemberDependencies(): AwsMemberDependencies {
  const region=process.env.AWS_REGION??process.env.AWS_DEFAULT_REGION??"ap-south-1";
  const table=process.env.SHAADISE_TABLE_NAME??"", pool=process.env.COGNITO_USER_POOL_ID??"";
  const db=DynamoDBDocumentClient.from(new DynamoDBClient({region}),{marshallOptions:{removeUndefinedValues:true}});
  const cognito=new CognitoIdentityProviderClient({region});
  const getItem=async<T>(PK:string,SK:string):Promise<T|null>=>{
    if(!table)throw new Error("SHAADISE_TABLE_NAME is not configured.");
    const r=await db.send(new GetCommand({TableName:table,Key:{PK,SK},ConsistentRead:true}));
    return (r.Item as T|undefined)??null;
  };
  const queryPrefix=async(PK:string,prefix:string):Promise<Array<Record<string,unknown>>>=>{
    if(!table)throw new Error("SHAADISE_TABLE_NAME is not configured.");
    const all:Array<Record<string,unknown>>=[];let cursor:Record<string,unknown>|undefined;
    do {
      const r=await db.send(new QueryCommand({TableName:table,KeyConditionExpression:"PK = :pk AND begins_with(SK, :prefix)",ExpressionAttributeValues:{":pk":PK,":prefix":prefix},ConsistentRead:true,Limit:100,...(cursor?{ExclusiveStartKey:cursor}:{})}));
      all.push(...(r.Items??[]) as Array<Record<string,unknown>>);cursor=r.LastEvaluatedKey as Record<string,unknown>|undefined;
    } while(cursor);
    return all;
  };
  return {
    getItem,
    queryEventMembers:(eventId)=>queryPrefix("EVENT#"+eventId,"MEMBER#"),
    queryUserMembershipKeys:async(sub)=>{
      if(!table)throw new Error("SHAADISE_TABLE_NAME is not configured.");
      const keys:Array<{PK:string;SK:string}>=[];let cursor:Record<string,unknown>|undefined;
      do {
        const r=await db.send(new QueryCommand({TableName:table,IndexName:"GSI1",KeyConditionExpression:"GSI1PK = :pk",ExpressionAttributeValues:{":pk":"USER#"+sub},Limit:100,...(cursor?{ExclusiveStartKey:cursor}:{})}));
        for(const item of r.Items??[])if(typeof item.PK==="string"&&typeof item.SK==="string")keys.push({PK:item.PK,SK:item.SK});
        cursor=r.LastEvaluatedKey as Record<string,unknown>|undefined;
      } while(cursor);
      return keys;
    },
    putMembership:async(item,expected)=>{
      if(!table)throw new Error("SHAADISE_TABLE_NAME is not configured.");
      try {
        await db.send(new PutCommand({TableName:table,Item:item,...(expected===undefined
          ?{ConditionExpression:"attribute_not_exists(PK) AND attribute_not_exists(SK)"}
          :{ConditionExpression:"attribute_exists(PK) AND #updatedAt = :expected",ExpressionAttributeNames:{"#updatedAt":"updatedAt"},ExpressionAttributeValues:{":expected":expected}})}));
        return true;
      } catch(error) { if(isConditionalFailure(error))return false;throw error; }
    },
    createOrGetCognitoUser:async(email)=>{
      if(!pool)throw new Error("COGNITO_USER_POOL_ID is not configured.");
      try {
        const r=await cognito.send(new AdminCreateUserCommand({UserPoolId:pool,Username:email,DesiredDeliveryMediums:["EMAIL"],UserAttributes:[{Name:"email",Value:email},{Name:"email_verified",Value:"true"}]}));
        return identity(r.User?.Attributes,true,r.User?.Enabled!==false);
      } catch(error) { if(!(error instanceof Error)||error.name!=="UsernameExistsException")throw error; }
      const existing=await cognito.send(new AdminGetUserCommand({UserPoolId:pool,Username:email}));
      return identity(existing.UserAttributes,false,existing.Enabled!==false);
    }
  };
}
