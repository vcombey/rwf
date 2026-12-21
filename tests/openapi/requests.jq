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
    "/pdf":{
      get:{operationId:"document",parameters:[{name:"type",in:"query",schema:{type:"string"}}],
           responses:{"200":(json({type:"string"})+{description:"URL"})}},
      post:{operationId:"pdf",
        requestBody:{required:true,content:{"application/octet-stream":{schema:{type:"string",format:"binary"}}}},
        responses:{"200":{description:"File",content:{"application/pdf":{schema:{type:"string",format:"binary"}}}},
                   "400":{description:"Invalid",content:{"application/json":{schema:{type:"object"}},
                                                        "application/scim+json":{schema:{type:"string"}}}}}}
    },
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
      Node:{type:"object",properties:{
        id:{type:"integer",minimum:1},next:{anyOf:[ref("Node"),{type:"null"}]},
        children:{type:"array",items:ref("Node")},edge:ref("Edge")
      },required:["id"],additionalProperties:false},
      invoice:($stripe.components.schemas.invoice | {
        type,required:["id"],properties:(.properties | {id,latest_revision})
      }),
      Nest:{type:"array",items:ref("Nest")},
      Intersection:{allOf:[
        {type:"object",properties:{n:{type:"number"},label:{type:"string",enum:["ok","no"]}}},
        {properties:{n:{type:"integer"},label:{type:"string",enum:["ok","maybe"]}}}
      ]},
      Edge:{type:"object",properties:{target:ref("Node")},required:["target"]},
      Labels:{type:"object",properties:{count:{type:"integer"}},additionalProperties:{type:"string"}},
      Impossible:{type:"object",properties:{blocked:{type:["null"],allOf:[ref("Labels")]}}},
      Version:{type:"string",pattern:"^\\d+\\.\\d+\\.\\d+$"},
      Contents:{type:"string",pattern:"^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$"},
      Endpoint:{type:"string",pattern:"^/v1/tax/calculations/[^/]+/line_items"},
      One:{oneOf:$overlap}, Any:{anyOf:$overlap},
      Item:{
        type:"object",required:["value","free"],
        properties:(
          ($gh.components.schemas["reaction-rollup"].properties | {"+1","-1"}) +
          {type:{type:"string"},"x-y":{type:"string"}, free:{type:"object"},
           invoice:ref("invoice"),nest:ref("Nest"),intersection:ref("Intersection"),node:ref("Node"),labels:ref("Labels"),version:ref("Version"),contents:ref("Contents"),
           endpoint:ref("Endpoint"),impossible:ref("Impossible"),value:ref("Choice"),limit:ref("One"),union:ref("Any"),milestone:$issue.milestone,
           details:{allOf:[{type:"object",properties:{label:{type:"string"},count:{type:"integer"}}}],
                    required:["label"],maxProperties:1}}
        )
      }
    }
  }
}
