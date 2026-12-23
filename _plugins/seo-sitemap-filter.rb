# frozen_string_literal: true

# Keep sitemap.xml focused on canonical, index-worthy URLs by excluding
# thin per-tag archive pages, paginated home listings (page2+), and utility files.
Jekyll::Hooks.register :site, :pre_render do |site|
  site.pages.each do |page|
    layout = page.data["layout"].to_s
    url = page.url.to_s

    if layout == "tag" || url.match?(%r{\A/page\d+/}) || url == "/llms.txt" || url == "/llms-full.txt"
      page.data["sitemap"] = false
    end
  end
end
