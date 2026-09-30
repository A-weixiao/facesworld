cd E:/GitHub/facesworld

# 1. 拼接：子模块在前（先定义），主控在后（后使用）
cat js/page-actions/author.js \
    js/page-actions/source.js \
    js/page-actions/rating.js \
    js/page-actions.js \
    > js/page-actions.new.js

mv js/page-actions.new.js js/page-actions.js
rm -rf js/page-actions

# 2. 所有 HTML 里删掉三个子模块的 script 标签
#    macOS：
find . -name "*.html" -not -path "./node_modules/*" -not -path "./tests/*" \
  -exec sed -i '' \
  -e '/<script src="\/js\/page-actions\/author.js"><\/script>/d' \
  -e '/<script src="\/js\/page-actions\/source.js"><\/script>/d' \
  -e '/<script src="\/js\/page-actions\/rating.js"><\/script>/d' \
  {} +

#    Linux：把 -i '' 换成 -i