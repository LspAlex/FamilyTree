// ===== 常量与状态 =====
const RELATION_TYPES = [
    '父亲','母亲','儿子','女儿','姐姐','妹妹','哥哥','弟弟',
    '妻子','丈夫','爷爷','奶奶','外公','外婆','孙子','孙女','外孙','外孙女'
];

const MALE_RELATIONS = ['父亲','儿子','哥哥','弟弟','丈夫','爷爷','外公','孙子','外孙'];
const FEMALE_RELATIONS = ['母亲','女儿','姐姐','妹妹','妻子','奶奶','外婆','孙女','外孙女'];
const SIBLING_TYPES = ['姐姐','妹妹','哥哥','弟弟'];
const PARENT_TYPES = ['母亲','父亲'];
const CHILD_TYPES = ['儿子','女儿'];
const VISIBLE_LINE_TYPES = ['母亲','父亲','妻子','丈夫'];

const STORAGE_KEY = 'familyTreeData';
const NODE_RADIUS = 18;
const HIT_RADIUS = 32;
const DRAG_THRESHOLD = 5;

let nodes = [];
let relationships = [];
let selectedNodeId = null;
let camera = { x: 0, y: 0 };
let nodeIdCounter = 0;
let isLeftDown = false;
let isPanning = false;
let mouseDownPos = { x: 0, y: 0 };
let dragStartCam = { x: 0, y: 0 };
let zoom = 1.0;
let stars = [];

// ===== 工具函数 =====
function generateNodeId() {
    return 'n_' + Date.now() + '_' + (nodeIdCounter++);
}
function generateRelId() {
    return 'r_' + Date.now() + '_' + (nodeIdCounter++);
}

function getGenderByRelation(relation) {
    if (MALE_RELATIONS.includes(relation)) return '男';
    if (FEMALE_RELATIONS.includes(relation)) return '女';
    return null;
}

function getNodeDisplayName(node) {
    const sameNameGender = nodes.filter(n => n.name === node.name && n.gender === node.gender);
    if (sameNameGender.length <= 1) {
        return node.name + '|' + node.gender;
    }
    const connectedRel = relationships.find(r => r.fromNodeId === node.id || r.toNodeId === node.id);
    if (connectedRel) {
        const otherId = connectedRel.fromNodeId === node.id ? connectedRel.toNodeId : connectedRel.fromNodeId;
        const other = nodes.find(n => n.id === otherId);
        if (other) {
            return node.name + '|' + node.gender + '|' + other.name;
        }
    }
    const idx = sameNameGender.indexOf(node) + 1;
    return node.name + '|' + node.gender + '|#' + idx;
}

// ===== 关系推断引擎 =====
function extractParentChildPairs(allRels) {
    const pairs = [];
    for (const r of allRels) {
        if (r.type === '母亲') {
            pairs.push({ parentId: r.fromNodeId, childId: r.toNodeId, parentType: '母亲' });
        } else if (r.type === '父亲') {
            pairs.push({ parentId: r.fromNodeId, childId: r.toNodeId, parentType: '父亲' });
        } else if (CHILD_TYPES.includes(r.type)) {
            const parent = nodes.find(n => n.id === r.toNodeId);
            if (parent) {
                const inferredType = parent.gender === '女' ? '母亲' : '父亲';
                pairs.push({ parentId: r.toNodeId, childId: r.fromNodeId, parentType: inferredType });
            }
        }
    }
    return pairs;
}

function extractSiblingPairs(allRels) {
    const pairs = [];
    for (const r of allRels) {
        if (SIBLING_TYPES.includes(r.type)) {
            pairs.push({ personId: r.toNodeId, siblingId: r.fromNodeId });
        }
    }
    return pairs;
}

function computeInferredRelationships() {
    const inferred = [];
    const pcPairs = extractParentChildPairs(relationships);
    const siblingPairs = extractSiblingPairs(relationships);
    for (const pc of pcPairs) {
        for (const sp of siblingPairs) {
            if (sp.personId === pc.childId) {
                const alreadyExists = relationships.some(r =>
                    (r.fromNodeId === pc.parentId && r.toNodeId === sp.siblingId &&
                     PARENT_TYPES.includes(r.type))
                ) || inferred.some(r =>
                    r.fromNodeId === pc.parentId && r.toNodeId === sp.siblingId
                );
                if (!alreadyExists) {
                    inferred.push({
                        id: '_inf_' + generateRelId(),
                        fromNodeId: pc.parentId,
                        toNodeId: sp.siblingId,
                        type: pc.parentType,
                        _inferred: true
                    });
                }
            }
        }
    }
    return inferred;
}

function getAllRelationships() {
    const inferred = computeInferredRelationships();
    return [...relationships, ...inferred];
}

// ===== 布局算法 =====
function autoLayout() {
    if (nodes.length === 0) return;
    const allRels = getAllRelationships();

    const childrenOf = {};
    const parentsOf = {};
    const spouseOf = {};
    const mothersOf = {};
    const fathersOf = {};

    for (const r of allRels) {
        if (r.type === '母亲') {
            if (!childrenOf[r.fromNodeId]) childrenOf[r.fromNodeId] = [];
            if (!childrenOf[r.fromNodeId].includes(r.toNodeId)) childrenOf[r.fromNodeId].push(r.toNodeId);
            mothersOf[r.toNodeId] = r.fromNodeId;
        } else if (r.type === '父亲') {
            if (!childrenOf[r.fromNodeId]) childrenOf[r.fromNodeId] = [];
            if (!childrenOf[r.fromNodeId].includes(r.toNodeId)) childrenOf[r.fromNodeId].push(r.toNodeId);
            fathersOf[r.toNodeId] = r.fromNodeId;
        }
    }

    for (const n of nodes) {
        const p = {};
        if (mothersOf[n.id]) p.mother = mothersOf[n.id];
        if (fathersOf[n.id]) p.father = fathersOf[n.id];
        if (p.mother || p.father) parentsOf[n.id] = p;
    }

    for (const n of nodes) {
        if (fathersOf[n.id] && mothersOf[n.id]) {
            spouseOf[fathersOf[n.id]] = mothersOf[n.id];
            spouseOf[mothersOf[n.id]] = fathersOf[n.id];
        }
    }

    const generation = {};
    const queue = [];
    for (const n of nodes) {
        if (!parentsOf[n.id]) {
            generation[n.id] = 0;
            queue.push(n.id);
        }
    }

    while (queue.length > 0) {
        const id = queue.shift();
        const gen = generation[id] || 0;
        const children = childrenOf[id] || [];
        for (const childId of children) {
            const childGen = gen + 1;
            if (generation[childId] === undefined || generation[childId] < childGen) {
                generation[childId] = childGen;
            }
            if (!queue.includes(childId)) queue.push(childId);
        }
    }

    let maxGen = 0;
    for (const n of nodes) {
        if (generation[n.id] !== undefined) maxGen = Math.max(maxGen, generation[n.id]);
    }
    let isolatedGen = 0;
    for (const n of nodes) {
        if (generation[n.id] === undefined) {
            generation[n.id] = isolatedGen++;
        }
    }

    for (const [p1, p2] of Object.entries(spouseOf)) {
        if (generation[p1] !== undefined && generation[p2] !== undefined) {
            const minGen = Math.min(generation[p1], generation[p2]);
            generation[p1] = minGen;
            generation[p2] = minGen;
        }
    }

    const genGroups = {};
    for (const n of nodes) {
        const g = generation[n.id] || 0;
        if (!genGroups[g]) genGroups[g] = [];
        if (!genGroups[g].includes(n.id)) genGroups[g].push(n.id);
    }

    const VERTICAL_GAP = 170;
    const HORIZONTAL_GAP = 120;
    const SPOUSE_GAP = 70;

    const positioned = new Set();

    function layoutNode(nodeId, preferredX, yLevel) {
        if (positioned.has(nodeId)) return;
        const node = nodes.find(n => n.id === nodeId);
        if (!node) return;
        node.x = preferredX;
        node.y = yLevel;
        positioned.add(nodeId);

        const spouseId = spouseOf[nodeId];
        if (spouseId && !positioned.has(spouseId)) {
            const spouse = nodes.find(n => n.id === spouseId);
            if (spouse) {
                spouse.x = node.x + SPOUSE_GAP;
                spouse.y = node.y;
                positioned.add(spouseId);
            }
        }

        const allChildren = [...(childrenOf[nodeId] || [])];
        if (spouseId) {
            const spouseChildren = childrenOf[spouseId] || [];
            for (const c of spouseChildren) {
                if (!allChildren.includes(c)) allChildren.push(c);
            }
        }

        if (allChildren.length === 0) return;

        let centerX = node.x;
        if (spouseId) {
            const spouse = nodes.find(n => n.id === spouseId);
            if (spouse) centerX = (node.x + spouse.x) / 2;
        }

        const childY = node.y + VERTICAL_GAP;
        const totalWidth = (allChildren.length - 1) * HORIZONTAL_GAP;
        const startX = centerX - totalWidth / 2;

        const sortedChildren = getSortedSiblings(allChildren);
        sortedChildren.forEach((childId, i) => {
            const childX = startX + i * HORIZONTAL_GAP;
            layoutNode(childId, childX, childY);
        });
    }

    const roots = nodes.filter(n => !parentsOf[n.id]);
    let rootIdx = 0;
    for (const root of roots) {
        if (!positioned.has(root.id)) {
            layoutNode(root.id, rootIdx * (HORIZONTAL_GAP * 2.5), (generation[root.id] || 0) * VERTICAL_GAP);
            rootIdx++;
        }
    }

    let unposIdx = 0;
    const maxY = nodes.filter(n => positioned.has(n.id)).reduce((m, n) => Math.max(m, n.y), 0) + VERTICAL_GAP;
    for (const n of nodes) {
        if (!positioned.has(n.id)) {
            n.x = unposIdx * HORIZONTAL_GAP;
            n.y = maxY + (unposIdx * 50);
            unposIdx++;
            positioned.add(n.id);
        }
    }

    for (const [genStr, nodeIds] of Object.entries(genGroups)) {
        const genNodes = nodeIds.map(id => nodes.find(n => n.id === id)).filter(Boolean);
        for (let i = 0; i < genNodes.length; i++) {
            for (let j = i + 1; j < genNodes.length; j++) {
                const dx = Math.abs(genNodes[i].x - genNodes[j].x);
                if (genNodes[i] && genNodes[j] && dx < HORIZONTAL_GAP * 0.4) {
                    const push = (HORIZONTAL_GAP * 0.4 - dx) / 2 + 10;
                    genNodes[i].x -= push;
                    genNodes[j].x += push;
                }
            }
        }
    }
}

// ===== 数据持久化 =====
function saveData() {
    const data = { nodes: nodes, relationships: relationships };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function loadData() {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
        try {
            const data = JSON.parse(saved);
            nodes = data.nodes || [];
            relationships = data.relationships || [];
            nodeIdCounter = nodes.length;
            return;
        } catch(e) {}
    }
    nodes = [];
    relationships = [];
}

function recomputeAll() {
    autoLayout();
    updateAllDropdowns();
    render();
}

// ===== 兄弟姐妹年龄排序 =====
function getSortedSiblings(childIds) {
    if (childIds.length <= 1) return childIds;
    const older = {};
    for (const id of childIds) older[id] = new Set();
    const allRels = getAllRelationships();
    for (const r of allRels) {
        if (!SIBLING_TYPES.includes(r.type)) continue;
        if (!childIds.includes(r.fromNodeId) || !childIds.includes(r.toNodeId)) continue;
        if (r.type === '哥哥' || r.type === '姐姐') {
            older[r.fromNodeId].add(r.toNodeId);
        } else {
            older[r.toNodeId].add(r.fromNodeId);
        }
    }
    const visited = new Set(), inPath = new Set(), result = [];
    function dfs(id) {
        if (visited.has(id)) return;
        if (inPath.has(id)) return;
        inPath.add(id);
        for (const younger of older[id]) {
            if (childIds.includes(younger)) dfs(younger);
        }
        inPath.delete(id);
        visited.add(id);
        result.push(id);
    }
    for (const id of childIds) {
        if (!visited.has(id)) dfs(id);
    }
    for (const id of childIds) {
        if (!result.includes(id)) result.push(id);
    }
    return result;
}

// ===== 下拉列表填充 =====
function populateRelatedNodeDropdown() {
    const select = document.getElementById('inputRelatedNode');
    select.innerHTML = '';
    if (nodes.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '-- 暂无节点 --';
        select.appendChild(opt);
        select.disabled = true;
        return;
    }
    const optEmpty = document.createElement('option');
    optEmpty.value = '';
    optEmpty.textContent = '-- 请选择 --';
    select.appendChild(optEmpty);
    nodes.forEach(n => {
        const opt = document.createElement('option');
        opt.value = n.id;
        opt.textContent = getNodeDisplayName(n);
        select.appendChild(opt);
    });
    select.disabled = false;
}

function populateDeleteDropdown() {
    const select = document.getElementById('deleteNodeSelect');
    select.innerHTML = '';
    const searchVal = document.getElementById('searchDeleteNode').value.trim().toLowerCase();
    if (nodes.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '-- 暂无节点 --';
        select.appendChild(opt);
        return;
    }
    const filtered = nodes.filter(n => {
        const display = getNodeDisplayName(n);
        return display.toLowerCase().includes(searchVal);
    });
    if (filtered.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '-- 无匹配结果 --';
        select.appendChild(opt);
        return;
    }
    filtered.forEach(n => {
        const opt = document.createElement('option');
        opt.value = n.id;
        opt.textContent = getNodeDisplayName(n);
        select.appendChild(opt);
    });
}

function updateAllDropdowns() {
    populateRelatedNodeDropdown();
    populateDeleteDropdown();
}

// ===== 节点操作 =====
function addNode() {
    const name = document.getElementById('inputName').value.trim();
    const gender = document.getElementById('inputGender').value;
    const relation = document.getElementById('inputRelation').value;
    const relatedNodeId = document.getElementById('inputRelatedNode').value;

    if (!name) {
        alert('请输入姓名');
        document.getElementById('inputName').focus();
        return;
    }

    const newNode = {
        id: generateNodeId(),
        name: name,
        gender: gender,
        x: 0,
        y: 0
    };
    nodes.push(newNode);

    if (relation && relatedNodeId) {
        relationships.push({
            id: generateRelId(),
            fromNodeId: newNode.id,
            toNodeId: relatedNodeId,
            type: relation
        });
    }

    saveData();
    recomputeAll();

    selectedNodeId = newNode.id;
    centerOnNode(newNode);

    document.getElementById('inputName').value = '';
    document.getElementById('inputName').focus();
}

function deleteSelectedNode() {
    const select = document.getElementById('deleteNodeSelect');
    const nodeId = select.value;
    if (!nodeId) {
        alert('请先选择要删除的节点');
        return;
    }

    const node = nodes.find(n => n.id === nodeId);
    if (!node) return;
    if (!confirm('确定要删除节点 "' + node.name + '" 及其所有关联关系吗？')) return;

    nodes = nodes.filter(n => n.id !== nodeId);
    relationships = relationships.filter(r => r.fromNodeId !== nodeId && r.toNodeId !== nodeId);

    if (selectedNodeId === nodeId) {
        selectedNodeId = null;
    }

    saveData();
    recomputeAll();

    select.value = '';
    document.getElementById('searchDeleteNode').value = '';
}

function clearAllData() {
    if (nodes.length === 0) return;
    if (!confirm('确定要清除所有节点和关系吗？\n此操作不可撤销！')) return;

    nodes = [];
    relationships = [];
    selectedNodeId = null;
    camera = { x: 0, y: 0 };

    saveData();
    recomputeAll();
}

// ===== 画布渲染 =====
function initStars(canvas) {
    stars = [];
    const count = Math.floor((canvas.width * canvas.height) / 4000);
    for (let i = 0; i < count; i++) {
        stars.push({
            x: Math.random() * canvas.width,
            y: Math.random() * canvas.height,
            r: Math.random() * 1.2 + 0.3,
            a: Math.random() * 0.5 + 0.2
        });
    }
}

function render() {
    const canvas = document.getElementById('canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    if (stars.length === 0) initStars(canvas);

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    for (const s of stars) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(180, 180, 220, ' + s.a + ')';
        ctx.fill();
    }

    const allRels = getAllRelationships();

    const selectedNode = nodes.find(n => n.id === selectedNodeId);
    const connectedNodeIds = new Set();
    const connectedRelIds = new Set();

    if (selectedNode) {
        // Parents: nodes with parent-child relationship TO selected node
        for (const r of allRels) {
            if ((r.type === '母亲' || r.type === '父亲') && r.toNodeId === selectedNodeId) {
                connectedNodeIds.add(r.fromNodeId);
                connectedRelIds.add(r.id);
            }
        }
        // Children: nodes with parent-child relationship FROM selected node
        for (const r of allRels) {
            if ((r.type === '母亲' || r.type === '父亲') && r.fromNodeId === selectedNodeId) {
                connectedNodeIds.add(r.toNodeId);
                connectedRelIds.add(r.id);
            }
        }
        // Siblings: share at least one parent with selected node
        const parentOfSelected = [];
        for (const r of allRels) {
            if ((r.type === '母亲' || r.type === '父亲') && r.toNodeId === selectedNodeId) {
                parentOfSelected.push(r.fromNodeId);
            }
        }
        for (const pid of parentOfSelected) {
            for (const r of allRels) {
                if ((r.type === '母亲' || r.type === '父亲') && r.fromNodeId === pid && r.toNodeId !== selectedNodeId) {
                    connectedNodeIds.add(r.toNodeId);
                    connectedRelIds.add(r.id);
                }
            }
        }
        connectedNodeIds.add(selectedNodeId);
    }

    // 计算子女连线起点（双亲中点）
    const childConnectionPoints = {};
    for (const r of allRels) {
        if (r.type === '母亲' || r.type === '父亲') {
            const childId = r.toNodeId;
            if (!childConnectionPoints[childId]) {
                childConnectionPoints[childId] = { mothers: [], fathers: [] };
            }
            if (r.type === '母亲') {
                childConnectionPoints[childId].mothers.push(r.fromNodeId);
            } else {
                childConnectionPoints[childId].fathers.push(r.fromNodeId);
            }
        }
    }

    const childLineOrigins = {};
    for (const [childId, cp] of Object.entries(childConnectionPoints)) {
        const child = nodes.find(n => n.id === childId);
        if (!child) continue;
        let ox = child.x, oy = child.y;
        const motherNode = cp.mothers.length > 0 ? nodes.find(n => n.id === cp.mothers[0]) : null;
        const fatherNode = cp.fathers.length > 0 ? nodes.find(n => n.id === cp.fathers[0]) : null;
        if (motherNode && fatherNode) {
            ox = (motherNode.x + fatherNode.x) / 2;
            oy = (motherNode.y + fatherNode.y) / 2;
        } else if (motherNode) {
            ox = motherNode.x;
            oy = motherNode.y;
        } else if (fatherNode) {
            ox = fatherNode.x;
            oy = fatherNode.y;
        }
        childLineOrigins[childId] = { x: ox, y: oy };
    }

    ctx.save();
    ctx.translate(w / 2 + camera.x, h / 2 + camera.y);
    ctx.scale(zoom, zoom);

    // ---- 绘制连线 ----
    for (const r of allRels) {
        if (!VISIBLE_LINE_TYPES.includes(r.type)) continue;
        const fromNode = nodes.find(n => n.id === r.fromNodeId);
        const toNode = nodes.find(n => n.id === r.toNodeId);
        if (!fromNode || !toNode) continue;

        const isHighlighted = connectedRelIds.has(r.id);
        const isInferred = r._inferred;

        let x1 = fromNode.x, y1 = fromNode.y;
        let x2 = toNode.x, y2 = toNode.y;

        if ((r.type === '母亲' || r.type === '父亲') && childLineOrigins[r.toNodeId]) {
            x1 = childLineOrigins[r.toNodeId].x;
            y1 = childLineOrigins[r.toNodeId].y;
            x2 = toNode.x;
            y2 = toNode.y;
        }

        if (isHighlighted) {
            ctx.save();
            ctx.shadowColor = 'rgba(255, 200, 50, 0.4)';
            ctx.shadowBlur = 12;
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = 'rgba(255, 200, 50, 0.9)';
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.restore();
        } else if (isInferred) {
            ctx.beginPath();
            ctx.setLineDash([4, 4]);
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = 'rgba(120, 180, 255, 0.4)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.setLineDash([]);
        } else {
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = 'rgba(80, 80, 120, 0.5)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }

        if (!isInferred || isHighlighted) {
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;
            ctx.fillStyle = isHighlighted ? 'rgba(255, 200, 50, 0.8)' : 'rgba(120, 120, 160, 0.5)';
            ctx.font = isHighlighted ? 'bold 11px sans-serif' : '11px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(r.type, mx, my - 6);
        }
    }

    // 双亲中点标记
    const drawnMps = new Set();
    for (const [, origin] of Object.entries(childLineOrigins)) {
        const key = origin.x.toFixed(1) + ',' + origin.y.toFixed(1);
        if (!drawnMps.has(key)) {
            drawnMps.add(key);
            ctx.beginPath();
            ctx.arc(origin.x, origin.y, 3, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(200, 200, 220, 0.4)';
            ctx.fill();
        }
    }

    // ---- 绘制节点 ----
    for (const n of nodes) {
        const isSelected = n.id === selectedNodeId;
        const isConnected = connectedNodeIds.has(n.id);
        const radius = isSelected ? 30 : (isConnected ? 24 : NODE_RADIUS);

        ctx.save();
        const glowR = radius * 3.5;
        const grad = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, glowR);
        if (isSelected) {
            grad.addColorStop(0, 'rgba(255, 220, 80, 0.35)');
            grad.addColorStop(1, 'rgba(255, 220, 80, 0)');
        } else if (isConnected) {
            grad.addColorStop(0, 'rgba(120, 255, 120, 0.25)');
            grad.addColorStop(1, 'rgba(120, 255, 120, 0)');
        } else {
            grad.addColorStop(0, 'rgba(100, 100, 180, 0.1)');
            grad.addColorStop(1, 'rgba(100, 100, 180, 0)');
        }
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(n.x, n.y, glowR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.save();
        if (isSelected) {
            ctx.shadowColor = 'rgba(255, 220, 80, 0.7)';
            ctx.shadowBlur = 20;
        } else if (isConnected) {
            ctx.shadowColor = 'rgba(120, 255, 120, 0.4)';
            ctx.shadowBlur = 12;
        }

        const bodyColor = (n.gender === '男')
            ? (isSelected ? '#4a8ad9' : (isConnected ? '#3a7bc8' : '#2a5a8a'))
            : (isSelected ? '#d94a8a' : (isConnected ? '#c83a7a' : '#8a2a5a'));

        ctx.beginPath();
        ctx.arc(n.x, n.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = bodyColor;
        ctx.fill();

        ctx.strokeStyle = isSelected ? '#ffdd44' : (isConnected ? '#88ff88' : 'rgba(200,200,220,0.25)');
        ctx.lineWidth = isSelected ? 3 : (isConnected ? 2 : 1);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.fillStyle = isSelected ? '#ffffff' : (isConnected ? '#e8e8e8' : '#999999');
        ctx.font = (isSelected ? 'bold 14px ' : '12px ') + 'sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(n.name, n.x, n.y + radius + 5);

        ctx.fillStyle = isSelected ? 'rgba(255,255,255,0.7)' : 'rgba(150,150,180,0.5)';
        ctx.font = '10px sans-serif';
        ctx.fillText(n.gender, n.x, n.y + radius + 22);
        ctx.restore();
    }

    ctx.restore();

    if (nodes.length === 0) {
        ctx.fillStyle = 'rgba(100, 100, 140, 0.3)';
        ctx.font = '16px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('在左侧面板添加家庭成员节点', w / 2, h / 2 - 10);
        ctx.font = '12px sans-serif';
        ctx.fillStyle = 'rgba(100, 100, 140, 0.2)';
        ctx.fillText('左键拖动画布 · 左键点击节点选择/居中', w / 2, h / 2 + 20);
    }
}


// ===== 自适应缩放 =====
function fitToScreen() {
    if (nodes.length === 0) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of nodes) {
        minX = Math.min(minX, n.x);
        maxX = Math.max(maxX, n.x);
        minY = Math.min(minY, n.y);
        maxY = Math.max(maxY, n.y);
    }
    const canvas = document.getElementById("canvas");
    const cw = canvas.width, ch = canvas.height;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const nw = maxX - minX + 120, nh = maxY - minY + 120;
    const pad = 60;
    const newZ = Math.min((cw - pad * 2) / nw, (ch - pad * 2) / nh, 3.0);
    if (newZ < 0.01) return;
    camera.x = -cx * newZ;
    camera.y = -cy * newZ;
    zoom = newZ;
    render();
}

// ===== 坐标转换 =====
function screenToWorld(sx, sy) {
    const canvas = document.getElementById('canvas');
    const w = canvas.width;
    const h = canvas.height;
    return { x: (sx - w / 2 - camera.x) / zoom, y: (sy - h / 2 - camera.y) / zoom };
}

function findNodeAtScreen(sx, sy) {
    const world = screenToWorld(sx, sy);
    for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (Math.hypot(n.x - world.x, n.y - world.y) < HIT_RADIUS) return n;
    }
    return null;
}

function centerOnNode(node) {
    camera.x = -node.x * zoom;
    camera.y = -node.y * zoom;
    render();
}

// ===== 画布事件 =====
function setupCanvasEvents() {
    const canvas = document.getElementById('canvas');
    const container = document.getElementById('canvas-container');

    function resize() {
        canvas.width = container.clientWidth;
        canvas.height = container.clientHeight;
        stars = [];
        render();
    }
    window.addEventListener('resize', resize);
    resize();

    canvas.addEventListener('mousedown', function(e) {
        if (e.button === 0) {
            isLeftDown = true;
            isPanning = false;
            mouseDownPos.x = e.clientX;
            mouseDownPos.y = e.clientY;
            dragStartCam.x = camera.x;
            dragStartCam.y = camera.y;
        }
    });

    canvas.addEventListener('mousemove', function(e) {
        if (isLeftDown) {
            const dx = e.clientX - mouseDownPos.x;
            const dy = e.clientY - mouseDownPos.y;
            if (!isPanning && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
                isPanning = true;
            }
            if (isPanning) {
                camera.x = dragStartCam.x + (e.clientX - mouseDownPos.x);
                camera.y = dragStartCam.y + (e.clientY - mouseDownPos.y);
                render();
            }
        }
    });

    canvas.addEventListener('mouseup', function(e) {
        if (e.button === 0) {
            if (!isPanning) {
                const rect = canvas.getBoundingClientRect();
                const sx = e.clientX - rect.left;
                const sy = e.clientY - rect.top;
                const hitNode = findNodeAtScreen(sx, sy);
                if (hitNode) {
                    selectedNodeId = hitNode.id;
                    centerOnNode(hitNode);
                } else {
                    selectedNodeId = null;
                    render();
                }
            }
            isLeftDown = false;
            isPanning = false;
        }
    });

    canvas.addEventListener('mouseleave', function() {
        isLeftDown = false;
        isPanning = false;
    });

    canvas.addEventListener('contextmenu', function(e) {
        e.preventDefault();
    });

    // 滚轮缩放
    canvas.addEventListener('wheel', function(e) {
        e.preventDefault();
        const r = canvas.getBoundingClientRect();
        const mx = e.clientX - r.left, my = e.clientY - r.top;
        const wx = (mx - canvas.width / 2 - camera.x) / zoom;
        const wy = (my - canvas.height / 2 - camera.y) / zoom;
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        const nz = Math.max(0.1, Math.min(zoom * factor, 5.0));
        camera.x = mx - canvas.width / 2 - wx * nz;
        camera.y = my - canvas.height / 2 - wy * nz;
        zoom = nz;
        render();
    }, { passive: false });

    // 双击自适应
    canvas.addEventListener('dblclick', function(e) {
        if (e.button === 0) {
            fitToScreen();
        }
    });
}

// ===== 数据导入/导出 =====
function exportData() {
    const data = { nodes: nodes, relationships: relationships };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'FamilyRelation.db';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function importData(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function(evt) {
        try {
            const data = JSON.parse(evt.target.result);
            if (!data.nodes || !data.relationships) throw new Error('invalid');
            nodes = data.nodes || [];
            relationships = data.relationships || [];
            nodeIdCounter = nodes.length;
            selectedNodeId = null;
            saveData();
            stars = [];
            recomputeAll();
        } catch (err) {
            alert('数据文件格式错误，请选择有效的 FamilyRelation.db 文件');
        }
    };
    reader.readAsText(file);
}

// ===== 初始化 =====
document.addEventListener('DOMContentLoaded', function() {
    loadData();
    setupCanvasEvents();
    recomputeAll();

    document.getElementById('btnAdd').addEventListener('click', addNode);
    document.getElementById('btnDelete').addEventListener('click', deleteSelectedNode);
    document.getElementById('btnClearAll').addEventListener('click', clearAllData);
    document.getElementById('btnExport').addEventListener('click', exportData);

    document.getElementById('btnImport').addEventListener('click', function() {
        document.getElementById('fileInput').click();
    });
    document.getElementById('fileInput').addEventListener('change', function(e) {
        importData(e.target.files[0]);
        e.target.value = '';
    });

    document.getElementById('inputRelation').addEventListener('change', function(e) {
        const gender = getGenderByRelation(e.target.value);
        if (gender) {
            document.getElementById('inputGender').value = gender;
        }
    });

    document.getElementById('searchDeleteNode').addEventListener('input', function() {
        populateDeleteDropdown();
    });

    document.getElementById('inputName').addEventListener('keydown', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            addNode();
        }
    });

    document.getElementById('inputRelation').addEventListener('change', function(e) {
        const hasRelation = e.target.value !== '';
        document.getElementById('inputRelatedNode').disabled = !hasRelation;
        if (!hasRelation) {
            document.getElementById('inputRelatedNode').value = '';
        } else if (nodes.length > 0 && !document.getElementById('inputRelatedNode').value) {
            document.getElementById('inputRelatedNode').selectedIndex = 1;
        }
    });
});
