# 栖云岛界面美术

以下四张图集使用内置 ImageGen 生成，按原始分辨率保存。打包时全部嵌入离线 HTML。时间控制、返回、关闭等小图标是 [glyphs.ts](../glyphs.ts) 中的内联 SVG。

[岛上界面](../../docs/qiyun-preview.jpg) · [工坊](../../docs/workshop-preview.jpg) · [序章](../../docs/story-preview.jpg)

## 资源与功能图标 [hud-icons.png](hud-icons.png)

四行四列。第一排是木材、小麦、面粉和面包。第二排是营造、仓库、居民和藏书楼。第三排是手记、岛屿、相机和设置。第四排是音乐、信封、玉牌和指南针。裁切范围由 [illustrations.ts](../illustrations.ts) 指定。

```text
Use case: stylized-concept
Production art for an original Chinese floating island village game. Draw a SQUARE TRANSPARENT sprite sheet, exactly FOUR evenly spaced columns by FOUR evenly spaced rows of 16 different standalone hand-painted spot illustration icons. No cell lines or frames, no text, no plaques or lettering. All exactly centered on an invisible square grid of 4x4 equal cells. Each object is fully visible within 80% of its own square, similar size, transparent gutters and background all around. Centers along both axes at 12.5%, 37.5%, 62.5%, 87.5%. Zero overlap. Layout is critical!
Aesthetic: exquisite classic Studio Ghibli style hand-painted anime cels of cozy household objects from a folktale village. Richly coloured, cheerful, warm and tactile, nostalgic sunlit watercolor gouache, dark brown hand-inked contour, crisp bold graphic silhouette with highlights, muted translucent cel shadows, very appealing round forms, expressive brushwork. Readable even tiny. Gentle top left key light. Not generic vector icons, no photorealism, no 3D, no glossy shading, NO gamified badges, no circles behind objects, no flat monochrome symbols, no white sticker outlines, no square icon tiles. No familiar characters. Isolated objects only.
EXACT ORDER left to right:
ROW 1: a small stack of three cut wooden logs bound with rope, dwarf green sprig / a tied bouquet of golden ripe wheat stalks / a short white canvas flour sack open with flour, tied with red thread and wooden scoop / a plump brown scored bread loaf.
ROW 2: chunky carpentry mallet crossed over a folded blue architectural plan, yellow handle / a stout wooden storage chest with metal corners and gold latch, lid slightly open / two friendly original happy village people head portraits together, one girl in straw hat and a boy with traditional hair bun / thick open book with cream pages, teal hardback and red ribbon bookmark.
ROW 3: a closed chestnut leather diary bound in string with a cream feather quill / tiny lush green floating rocky island with one red Chinese pavilion with teal roof, old tree and falling waterfall / nostalgic turquoise and brown brass rangefinder camera with round lens and red strap / big round aged brass cogwheel with dark teal axle and exactly eight pronounced teeth.
ROW 4: a large teal-blue pair of joined musical notes decorated with red cord and a sprig / sealed ivory envelope with vermilion red wax seal / Chinese carved round jade ring amulet with red hanging tassel / vintage compass of gold and turquoise, with red needle.
This is strictly one even 4x4 sprite sheet with alpha background. No extra elements. No lettering anywhere.
```

## 木牌与纸张 [hud-boards.png](hud-boards.png)

从上至下依次是岛名木牌、卷轴、菜单木架、确认操作、危险操作和布质题签。文字和点击范围由 HTML 负责。

```text
Use case: stylized-concept
An actual transparent background game UI sprite atlas of SIX completely blank exquisitely hand-painted artisanal wooden sign boards and ribbon panels for a cozy Chinese floating village game. Each element is horizontal, wide, EMPTY, solid-filled edge to edge, ready for live text later. Canvas is square. Six rows and exactly one separate sign per row. All rows evenly spaced. Each plaque takes up about 90% of the full canvas width and 12-13% of the canvas height. Exact center of each element at 50% of the width and exactly 8.33%, 25%, 41.67%, 58.33%, 75%, 91.67% of the canvas height respectively. Keep 3% transparent gutter between sprites! No overlap. All elements seen straight from the front. Slight hand-painted irregularity. NO printed shapes or words on surfaces. No words, letters, symbols, frames, images in the center. No characters.
Aesthetic: magnificent classic Studio Ghibli style traditional animation. Rustic, pastoral, handcrafted with warm watercolor, varied honeyed gouache paint, natural brush strokes, elegant dark brown thin pencil contours, crisp sunlit edges. Down-to-earth nostalgic handmade materials, wooden edges, small brass nailheads, light patina, dappled leaves and gentle cel shadows. High quality bespoke game art. Keep ornaments confined to extreme corners of each panel so at least central 80% is EMPTY! Muted, vibrant, robust, legible. No shiny 3D or ornate fantasy gold rococo or gradients.
6 rows from top to bottom:
1. A broad warm honey-colored golden cedar wooden plank with substantial beveled warm brown bark edges, rounded sawn corners set with two tiny iron nails and a wisp of fresh green ivy with a tiny white daisy in the top left corner. Soft natural wood grain, smooth light tan central writing surface, empty.
2. An unrolled, filled-in, warm ivory parchment scroll, with the two short sides slightly rolled at the ends around slim vertical wood rods. Small faded red cord at each end. Top and bottom smooth and very gently curling, center blank, clean pale cream.
3. A chunky dark walnut wooden shelf, dark caramel broad plank with a lighter golden top trim, handmade rough carved corners, brass corner brackets, fresh leafy branches with a couple tiny white flowers curling around each extreme end. This is a base for icons, bare wood across the span.
4. A long forest green painted wooden plank with charming softly worn edges, two little copper nails on ends, subtle highlights. Center plain DARK leaf green, some wood grain.
5. A long dark red ochre painted wooden plank with charming softly worn edges, brass tack at each end. Center plain dark vermilion.
6. A long pale cream cloth banner sign with notch cut swallowtail ends, thick folds and small discreet ochre sewn hems along edges and two delicately painted green leaves at the ends. Warm and charming, blank pale center.
No room or floor or wall. Empty plaques separated on transparent ALPHA background. No type or lettering of any kind.
```

## 弹窗插画 [hud-vignettes.png](hud-vignettes.png)

从左至右分四排，依次为麦田、水磨坊、烘焙坊、营造、藏书楼、《两只碗》、云港和村落。每个窗口的插画和题签由 [windows.ts](../windows.ts) 选择。

```text
Use case: stylized-concept
Illustration asset atlas for an original cozy East Asian floating village life game. 16:9 LANDSCAPE CANVAS containing precisely EIGHT lush and evocative wide environment background illustrations neatly arranged edge to edge in a regular grid, 2 columns x 4 rows. Each one is a self-contained very wide horizontal panorama with ratio about 3.55:1. All eight exactly the same size, perfectly aligned on invisible grid. Clean cuts between illustrations at exactly 50% width, 25%, 50%, and 75% height. NO outlines or white gutters or frames. Fill every rectangle to its edges. No captions or writing anywhere. No people or characters. These are landscape illustrations to put on game journal pages, not finished interface designs.
Art direction: cinematic classic Studio Ghibli style gouache animation background paintings, beautiful stylized cel art. Saturated true summer colors, clear cerulean sky, billowing vanilla clouds, lush windswept foliage, brilliant late afternoon golden sunlight, natural cool shadow, delicate pencil and ink, nostalgic, rustic, peaceful and inviting. Ancient Chinese countryside on islands floating way above a sea of clouds, teal tile roofs, red beams. Each illustration richly layered with distinct readable focal point in middle and slightly RIGHT. Unique compositions. Exact layout follows:
TOP row LEFT panorama: close-up of wind in golden wheat fields, a straw sunhat resting on a wooden fence on the right, distant hills. TOP row RIGHT: gigantic wooden waterwheel on a small tiled Chinese watermill, white foaming turquoise stream surrounded by greenery, red arched bridge.
SECOND row LEFT: indoors in a snug rustic bakery, brick oven with glowing fire on left and baskets of fresh round crusty loaves on the right and a few ears of wheat. SECOND row RIGHT: a woodworker's bench in a garden, a wooden mallet and a plane with curled wood shavings and plans on right, beyond the table see a little timber garden pavilion and flowering pink trees.
THIRD row LEFT: a cozy traditional Chinese library with dark timber shelves of bound books, sunbeams over a desk with an open book, earthenware pot and scrolls, leafy green tree through a lattice window. THIRD row RIGHT: close-up of a rustic wooden supper table set for two with two steaming ivory porcelain bowls of scallion noodle soup with chopsticks, warm lantern in a rainy night kitchen.
BOTTOM row LEFT: wooden pier extending into a sunny blue summer sky and enormous puffy white clouds with a very small original fantasy red sail flying wooden airship moored to it. BOTTOM row RIGHT: a panoramic view of a serene Chinese island village, tiled roofs among bright green trees, central red Chinese library pavilion with sweeping teal tiled roof, perched on a floating island in white clouds under a deep azure sky.
No text, no signs, no symbols, no UI, no labels. 2 columns by 4 rows, exactly 8 wide rectangular painted panoramas, full bleed.
```

## 居民肖像 [hud-portraits.png](hud-portraits.png)

从左至右依次为农人艾米、磨坊师阿砚和面包师桂婶。用于居民名册、对话和工坊。岛上的行走小人继续由 Canvas 绘制。

```text
Create a very wide horizontal transparent PNG game art sprite sheet with EXACTLY THREE lovely separate, expressive original adult villager bust portraits. Coloured ink lines, soft gouache textures and masterful cel painted shading, beautiful warm sunny light, in the whimsical, nostalgic Studio Ghibli hand-painted pastoral fantasy animation style. The setting is an ancient Chinese village on a floating island. It must look like the three villagers belong in the same game. Character model sheets, no text, no letters, no icons, no backgrounds, no frame, no shadow outside, no halos. Each sprite must be fully contained within its own equal third with clear transparent air between, no parts touching. Wide horizontal canvas aspect ratio 3:1, thirds are square cells. All three smiling and warm, open vivid dark brown eyes, expressive faces with personality in the same scale, shown from chest up with soft rounded bottom edge floating on TRANSPARENT background. Busts occupy 88 percent of each cell with generous clear margins. Portraits should be strong and readable at 80px, warm earthy colors, a slight blush, small lively details. Left third, centered at 16.6 percent width: a cheerful young adult woman farmer with a wide straw summer hat, red ribbon around it and little gold wheat sprig, two dark braids with red ties, teal green crossed robe, friendly smile and happy eyes. Middle third centered at 50 percent: a gentle handsome young adult male watermill worker, dark hair tied up in a traditional high round topknot with a dark blue band, traditional cornflower blue work robe with light blue lapels, warm kind grin, a bit of flour on one cheek. Right third centered at 83.3 percent: a merry plump middle aged woman baker with black hair with a little grey tied back in a bun, tangerine orange kimono sleeves, ivory apron, little red patterned white headscarf wrapped over her hair, laughing eyes, round cheeks, loves her job. Three isolated portraits in a single row only. Beautiful confident artisan drawing on a completely transparent canvas. Original designs, no characters from existing films.
```
