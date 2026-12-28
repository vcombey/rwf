# Prepare localized content for the RWF application. No HTML templates here.
def tr: if $locale=="fr" then .[1] else .[0] end;
def numbered($i): (($i+1)|tostring)+". "+.;
def excerpt:
  if .file then
    ($files[0][.file] // error(.file)) as $source |
    {file, path:(.file|ltrimstr("examples/journal/")), line:.lines[0],
     language:(.file|split(".")|last),
     code:(if .lines then .lines as $l | $source|split("\n")|.[$l[0]-1:$l[1]]|join("\n") else $source end)}
  else {code:.sample} end;
def chapter:
  {slug, title:(.title|tr), label:((.label // .title)|tr), intro:(.intro|tr),
   tips:[.tips[]|tr], practical:(.lead != null),
   decisions:[.adr[]? | {path, title:(.title|tr)}],
   parts:([. + {id:"example",title:.section}, .steps[]?] | to_entries |
     map(.key as $i | .value |
       {id, name:(.title|tr|numbered($i)), lead:((.lead|tr)//""), detail:(.detail|tr)} + excerpt)),
   terms:([.slug, (.label|tr), (.title|tr), (.intro|tr), (.section|tr), (.lead|tr), (.detail|tr),
           (.tips[]|tr), (.steps[]? | (.title|tr), (.lead|tr), (.detail|tr))]
          | map(select(. != null)) | join(" ") | gsub("<[^>]+>";" "))};

# Keep the landing SQL demo synchronized with the actual Journal action.
def query:
  $files[0]["examples/journal/routes/article/[slug]/get.rt"] |
  (capture("(?<query>async fn load_article[\\s\\S]*?\"#\\)\\.await\\?;)").query // error("Missing article query")) |
  [scan("async fn|sql!|\\{slug\\}|\\{user\\}|\"article\\.[a-z.]+\"|\\w+|[^\\w\"{]+|.")];

{locale:$locale, base:$base, repo:$repo, query:query,
 overview:(.[0].overview|{title:(.title|tr),intro:(.intro|tr)}),
 groups:(to_entries | map(.key as $i | .value |
   {id, name:(.name|tr|numbered($i)), pages:[.pages[]|chapter]}))}
