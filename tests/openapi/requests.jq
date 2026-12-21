# Offline echo routes with real wire shapes and deliberately overlapping branches.
def ref($name): {"$ref": ("#/components/schemas/" + $name)};
def json($shape): {content:{"application/json":{schema:$shape}}};
def echo($id;$shape): {post:{
  operationId:$id, requestBody:(json($shape) + {required:true}),
  responses:{"200":(json($shape) + {description:"Round trip"})}
}};
.[0] as $gh | .[1] as $stripe |
$gh.paths["/repos/{owner}/{repo}/issues"].post.requestBody.content["application/json"].schema.properties as $issue |
$stripe.paths["/v1/accounts"].get.parameters as $filters |
[{type:"number"},{type:"integer"}] as $overlap |
{
  openapi:"3.1.0", info:{title:"Corpus",version:"1"},
  paths:{
    "/values":echo("echo";ref("Item")),
    "/amounts":echo("amounts";{type:"array",items:ref("Amount")}),
    "/filters":{get:{
      operationId:"filter",
      parameters:([("created","expand") as $key | $filters[] | select(.name==$key)] +
        [$stripe.paths["/v1/billing/credit_balance_summary"].get.parameters[] | select(.name=="filter") | .required=false] +
        [$gh.paths["/advisories"].get.parameters[] | select(.name=="cwes")]),
      responses:{"200":(json({type:"string"}) + {description:"URL"})}
    }}
  },
  security:$stripe.security,
  components:{
    securitySchemes:$stripe.components.securitySchemes,
    schemas:{
      Amount:{type:"number",minimum:-5.5,exclusiveMaximum:9007199254740992},
      Choice:$issue.title,
      One:{oneOf:$overlap}, Any:{anyOf:$overlap},
      Item:{
        type:"object",required:["value","free"],
        properties:(
          ($gh.components.schemas["reaction-rollup"].properties | {"+1","-1"}) +
          {type:{type:"string"},"x-y":{type:"string"}, free:{type:"object"},
           value:ref("Choice"),limit:ref("One"),union:ref("Any"),milestone:$issue.milestone,
           details:{allOf:[{type:"object",properties:{label:{type:"string"},count:{type:"integer"}}}],
                    required:["label"],maxProperties:1}}
        )
      }
    }
  }
}
