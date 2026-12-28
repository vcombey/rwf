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

# Show the relevant routes and one SQL slice from Journal for each example.
def offline($routes; $slice):
  $files[0]["examples/journal/offline.rt"] as $file |
  ($file | (capture("(?<fn>pub fn routes\\(\\).*?\n})"; "m").fn // error("Missing routes()")) | split("\n")) as $fn |
  ($fn | map(select(test("OfflineRoute::(" + ($routes | join("|")) + "),")))) as $lines |
  if ($lines | length) != ($routes | length) then error("Missing offline routes for " + $slice) else . end |
  ($file | capture("(?<sql>sync_slice!\\(eager " + $slice + "\\(.*?\"\\);)"; "m").sql // error("Missing slice " + $slice)) as $sql |
  [$fn[:2][], "        // …", $lines[], $fn[-2:][], "",
   ($sql | sub(" -> "; "\n  -> ") | sub(" FROM article_"; "\n  FROM article_")
         | sub(" WHERE "; "\n  WHERE ") | sub(" IN \\("; " IN (\n    ") | sub("@articles\\)"; "@articles\n  )"))] | join("\n");

{locale:$locale, base:$base, repo:$repo, query:query,
 offline:{
   articles:offline(["Editor","EditArticle","CreateArticle","UpdateArticle"]; "viewer_articles"),
   comments:offline(["Article","CommentPage","Comment"]; "related_comments"),
   favorites:offline(["Article","Favorite","Unfavorite"]; "related_favorites")
 },
 overview:(.[0].overview|{title:(.title|tr),intro:(.intro|tr)}),
 groups:(to_entries | map(.key as $i | .value |
   {id, name:(.name|tr|numbered($i)), pages:[.pages[]|chapter]}))}
