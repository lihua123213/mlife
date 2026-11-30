import bpy
import math
import os
import random
import json
from mathutils import Vector, Quaternion, Euler

ROOT = r"C:/Users/you微卜/Documents/Qoder/2026-11-19/8be96f7b/konbini-rain"
SRC = r"C:/Users/you微卜/Tools/CatCafeAssets/vuena/animal_cat.fbx"
OUT = ROOT + "/public/models/cat-cafe.glb"
PREVIEW = r"C:/Users/you微卜/Tools/CatCafeAssets/cat-preview.png"
random.seed(190191)


def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def morph_point(p):
    """Turn the approved CC0 base into a lean, long-legged short-haired cat."""
    x, y, z = p
    head_w = smoothstep(0.06, 0.15, -y) * smoothstep(0.18, 0.27, z)
    # Long torso, slender limbs, markedly smaller skull and shorter ears.
    x *= 0.68 * (1.0 - 0.56 * head_w)
    x *= 1.0 - 0.22 * (1.0 - smoothstep(0.075, 0.18, z))
    y *= 1.22
    y = -0.105 + (y + 0.105) * (1.0 - 0.32 * head_w) - 0.028 * head_w
    muzzle_w = smoothstep(0.17, 0.26, -y) * smoothstep(0.25, 0.32, z) * (1.0 - smoothstep(0.40, 0.49, z))
    y -= 0.026 * muzzle_w
    if z < 0.11:
        z *= 1.30
    else:
        z = 0.143 + (z - 0.11) + 0.012 * smoothstep(0.11, 0.20, z)
    z = 0.300 + (z - 0.300) * (1.0 - 0.46 * head_w)
    ear = smoothstep(0.38, 0.43, z) * smoothstep(0.015, 0.045, abs(x)) * (1.0 - smoothstep(0.095, 0.15, abs(x)))
    z = 0.400 + (z - 0.400) * (1.0 - 0.20 * ear)
    return Vector((x, y, z))


def white_mask(p):
    x, y, z = p
    belly = (1.0 - smoothstep(0.105, 0.190, z)) * (1.0 - smoothstep(0.18, 0.31, abs(y)))
    chest = (1.0 - smoothstep(0.185, 0.275, z)) * (1.0 - smoothstep(-0.19, -0.015, y))
    muzzle = (1.0 - smoothstep(-0.275, -0.205, y)) * smoothstep(0.285, 0.315, z) * (1.0 - smoothstep(0.335, 0.370, z))
    paws = 1.0 - smoothstep(0.025, 0.075, z)
    tail_tip = smoothstep(0.31, 0.39, y) * 0.55
    return max(belly, chest, muzzle, paws, tail_tip)


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for datablocks in (bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.actions, bpy.data.images, bpy.data.curves):
        for block in list(datablocks):
            datablocks.remove(block)


def bind_to_bone(obj, arm, bone_name):
    obj.parent = arm
    obj.matrix_parent_inverse.identity()
    vg = obj.vertex_groups.new(name=bone_name)
    vg.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
    mod = obj.modifiers.new(name='CatRig', type='ARMATURE')
    mod.object = arm
    mod.use_vertex_groups = True


def set_smooth(obj):
    if obj.type == 'MESH':
        for poly in obj.data.polygons:
            poly.use_smooth = True


def make_principled(name, color, roughness=0.7, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    return mat


def make_sphere(name, location, scale, material, arm, bone='Head', segments=24, rings=12):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(material)
    set_smooth(obj)
    bind_to_bone(obj, arm, bone)
    return obj


def ray_surface(obj, x, z, front=-1.0):
    hit, loc, normal, index = obj.ray_cast(Vector((x, front, z)), Vector((0.0, 1.0, 0.0)), distance=3.0)
    return loc if hit else Vector((x, -0.22, z))


def make_curve_mesh(name, points, bevel, material, arm, bone='Head'):
    curve = bpy.data.curves.new(name, type='CURVE')
    curve.dimensions = '3D'
    curve.resolution_u = 2
    curve.bevel_depth = bevel
    curve.bevel_resolution = 2
    spline = curve.splines.new('POLY')
    spline.points.add(len(points) - 1)
    for i, p in enumerate(points):
        spline.points[i].co = (*p, 1.0)
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target='MESH')
    obj = bpy.context.object
    obj.data.materials.append(material)
    set_smooth(obj)
    bind_to_bone(obj, arm, bone)
    return obj


def make_nose(arm, body):
    z = 0.312
    c = ray_surface(body, 0.0, z)
    w, h = 0.012, 0.008
    yf, yb = c.y - 0.011, c.y - 0.001
    verts = [
        (-w, yf, z + h * 0.45), (w, yf, z + h * 0.45), (0, yf, z - h * 0.65),
        (-w, yb, z + h * 0.45), (w, yb, z + h * 0.45), (0, yb, z - h * 0.65),
    ]
    faces = [(0, 2, 1), (3, 4, 5), (0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)]
    mesh = bpy.data.meshes.new('NoseMesh')
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new('Nose', mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(make_principled('Nose_Leather', (0.22, 0.055, 0.065), 0.38))
    set_smooth(obj)
    bind_to_bone(obj, arm, 'Head')
    return obj


def add_face_details(arm, body):
    rim_mat = make_principled('Eye_Rim', (0.055, 0.022, 0.010), 0.42)
    amber = make_principled('Eye_Amber', (0.42, 0.20, 0.035), 0.14)
    amber.node_tree.nodes['Principled BSDF'].inputs['IOR'].default_value = 1.42
    pupil_mat = make_principled('Pupil', (0.003, 0.002, 0.001), 0.10)
    glint_mat = make_principled('Eye_Glint', (0.95, 0.97, 1.0), 0.05)
    whisker_mat = make_principled('Whisker', (0.72, 0.69, 0.61), 0.5)
    mouth_mat = make_principled('Mouth_Line', (0.045, 0.018, 0.015), 0.6)
    inner_ear_mat = make_principled('Inner_Ear', (0.48, 0.19, 0.17), 0.72)

    for side, label in ((-1, 'L'), (1, 'R')):
        x = side * 0.021
        z = 0.341
        c = ray_surface(body, x, z)
        eye_y = c.y - 0.0022
        make_sphere('Eye_Rim_' + label, (x, eye_y, z), (0.0106, 0.0050, 0.0125), rim_mat, arm)
        make_sphere('Eye_' + label, (x, eye_y - 0.0015, z), (0.0090, 0.0047, 0.0110), amber, arm)
        make_sphere('Pupil_' + label, (x, eye_y - 0.0060, z - 0.001), (0.0022, 0.0007, 0.0072), pupil_mat, arm, segments=20, rings=10)
        make_sphere('Glint_' + label, (x - 0.0024, eye_y - 0.0067, z + 0.0036), (0.0010, 0.0004, 0.0010), glint_mat, arm, segments=12, rings=8)
        lid_pts = []
        for i in range(13):
            a = math.pi * i / 12.0
            xx = x + math.cos(a) * 0.0107
            zz = z + math.sin(a) * 0.0125
            yy = ray_surface(body, xx, zz).y - 0.0046
            lid_pts.append((xx, yy, zz))
        make_curve_mesh('UpperLid_' + label, lid_pts, 0.00042, mouth_mat, arm)

        # Five fine whiskers per side, with a slight downward sweep.
        for i in range(5):
            root_x = side * (0.009 + 0.0006 * i)
            root_z = 0.307 + (i - 2) * 0.0021
            root_y = ray_surface(body, root_x, root_z).y - 0.006
            end_x = side * (0.056 + 0.006 * (i % 3))
            end_z = root_z + (i - 2) * 0.0065
            end_y = root_y - 0.017 - 0.002 * (i % 2)
            mid = ((root_x + end_x) * 0.5, root_y - 0.009, (root_z + end_z) * 0.5 + 0.002)
            make_curve_mesh('Whisker_%s_%d' % (label, i), [(root_x, root_y, root_z), mid, (end_x, end_y, end_z)], 0.00011, whisker_mat, arm)

        # Soft inner-ear insert conformed to the deformed source ears.
        ear_pts = [(side * 0.019, 0.394), (side * 0.044, 0.399), (side * 0.039, 0.423)]
        ev = []
        for xx, zz in ear_pts:
            yy = ray_surface(body, xx, zz).y - 0.0012
            ev.append((xx, yy, zz))
        mesh = bpy.data.meshes.new('InnerEarMesh_' + label)
        mesh.from_pydata(ev, [], [(0, 1, 2)])
        mesh.update()
        obj = bpy.data.objects.new('InnerEar_' + label, mesh)
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(inner_ear_mat)
        bind_to_bone(obj, arm, 'Ear_' + label)

    make_nose(arm, body)
    nose_c = ray_surface(body, 0.0, 0.312)
    for side, label in ((-1, 'L'), (1, 'R')):
        pts = []
        for i in range(6):
            t = i / 5.0
            xx = side * 0.009 * t
            zz = 0.303 - 0.009 * t + 0.0013 * math.sin(t * math.pi)
            yy = ray_surface(body, xx, zz).y - 0.0075
            pts.append((xx, yy, zz))
        make_curve_mesh('Mouth_' + label, pts, 0.00032, mouth_mat, arm)


def create_fur_material(body):
    mat = bpy.data.materials.new('Cat_Fur_PBR')
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    tc = nt.nodes.new('ShaderNodeTexCoord')
    attr = nt.nodes.new('ShaderNodeAttribute')
    attr.attribute_name = 'FurWhite'
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 5.5
    noise.inputs['Detail'].default_value = 5.0
    noise.inputs['Roughness'].default_value = 0.72
    nt.links.new(tc.outputs['Object'], noise.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.16
    ramp.color_ramp.elements[0].color = (0.38, 0.075, 0.008, 1)
    ramp.color_ramp.elements[1].position = 0.84
    ramp.color_ramp.elements[1].color = (0.88, 0.38, 0.055, 1)
    nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])

    # Subtle tabby banding, broken up by the same low-frequency fur noise.
    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'Y'
    wave.inputs['Scale'].default_value = 18.0
    wave.inputs['Distortion'].default_value = 4.5
    wave.inputs['Detail'].default_value = 2.0
    wave.inputs['Detail Scale'].default_value = 1.2
    nt.links.new(tc.outputs['Object'], wave.inputs['Vector'])
    stripe_ramp = nt.nodes.new('ShaderNodeValToRGB')
    stripe_ramp.color_ramp.elements[0].position = 0.30
    stripe_ramp.color_ramp.elements[0].color = (0.42, 0.14, 0.025, 1)
    stripe_ramp.color_ramp.elements[1].position = 0.70
    stripe_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1)
    nt.links.new(wave.outputs['Fac'], stripe_ramp.inputs['Fac'])
    mix_stripe = nt.nodes.new('ShaderNodeMixRGB')
    mix_stripe.blend_type = 'MULTIPLY'
    mix_stripe.inputs[0].default_value = 0.20
    nt.links.new(ramp.outputs['Color'], mix_stripe.inputs[1])
    nt.links.new(stripe_ramp.outputs['Color'], mix_stripe.inputs[2])

    edge_noise = nt.nodes.new('ShaderNodeTexNoise')
    edge_noise.inputs['Scale'].default_value = 28.0
    edge_noise.inputs['Detail'].default_value = 3.0
    nt.links.new(tc.outputs['Object'], edge_noise.inputs['Vector'])
    mask_math = nt.nodes.new('ShaderNodeMath')
    mask_math.operation = 'MULTIPLY_ADD'
    mask_math.inputs[1].default_value = 0.32
    mask_math.inputs[2].default_value = -0.08
    nt.links.new(edge_noise.outputs['Fac'], mask_math.inputs[0])
    mask_add = nt.nodes.new('ShaderNodeMath')
    mask_add.operation = 'ADD'
    nt.links.new(attr.outputs['Color'], mask_add.inputs[0])
    nt.links.new(mask_math.outputs[0], mask_add.inputs[1])
    mask_clamp = nt.nodes.new('ShaderNodeMath')
    mask_clamp.operation = 'MINIMUM'
    mask_clamp.inputs[1].default_value = 1.0
    nt.links.new(mask_add.outputs[0], mask_clamp.inputs[0])
    mask_ramp = nt.nodes.new('ShaderNodeValToRGB')
    mask_ramp.color_ramp.elements[0].position = 0.30
    mask_ramp.color_ramp.elements[0].color = (0, 0, 0, 1)
    mask_ramp.color_ramp.elements[1].position = 0.62
    mask_ramp.color_ramp.elements[1].color = (1, 1, 1, 1)
    nt.links.new(mask_clamp.outputs[0], mask_ramp.inputs['Fac'])

    mix_white = nt.nodes.new('ShaderNodeMixRGB')
    mix_white.inputs[2].default_value = (0.88, 0.85, 0.78, 1)
    nt.links.new(mask_ramp.outputs['Color'], mix_white.inputs[0])
    nt.links.new(mix_stripe.outputs[0], mix_white.inputs[1])
    nt.links.new(mix_white.outputs[0], bsdf.inputs['Base Color'])

    fine = nt.nodes.new('ShaderNodeTexNoise')
    fine.inputs['Scale'].default_value = 240.0
    fine.inputs['Detail'].default_value = 2.0
    fine.inputs['Roughness'].default_value = 0.75
    nt.links.new(tc.outputs['Object'], fine.inputs['Vector'])
    bump1 = nt.nodes.new('ShaderNodeBump')
    bump1.inputs['Strength'].default_value = 0.16
    bump1.inputs['Distance'].default_value = 0.00055
    nt.links.new(fine.outputs['Fac'], bump1.inputs['Height'])
    fibres = nt.nodes.new('ShaderNodeTexWave')
    fibres.wave_type = 'BANDS'
    fibres.bands_direction = 'Z'
    fibres.inputs['Scale'].default_value = 420.0
    fibres.inputs['Distortion'].default_value = 9.0
    fibres.inputs['Detail'].default_value = 2.0
    nt.links.new(tc.outputs['Object'], fibres.inputs['Vector'])
    bump2 = nt.nodes.new('ShaderNodeBump')
    bump2.inputs['Strength'].default_value = 0.09
    bump2.inputs['Distance'].default_value = 0.00025
    nt.links.new(fibres.outputs['Fac'], bump2.inputs['Height'])
    nt.links.new(bump1.outputs['Normal'], bump2.inputs['Normal'])
    nt.links.new(bump2.outputs['Normal'], bsdf.inputs['Normal'])

    rough = nt.nodes.new('ShaderNodeMapRange')
    rough.inputs['From Min'].default_value = 0.0
    rough.inputs['From Max'].default_value = 1.0
    rough.inputs['To Min'].default_value = 0.70
    rough.inputs['To Max'].default_value = 0.88
    nt.links.new(fine.outputs['Fac'], rough.inputs['Value'])
    nt.links.new(rough.outputs['Result'], bsdf.inputs['Roughness'])
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['IOR'].default_value = 1.45
    bsdf.inputs['Specular IOR Level'].default_value = 0.32
    bsdf.inputs['Sheen Weight'].default_value = 0.32
    bsdf.inputs['Sheen Roughness'].default_value = 0.68
    bsdf.inputs['Subsurface Weight'].default_value = 0.015
    body.data.materials.clear()
    body.data.materials.append(mat)
    return mat


def bake_maps(body, mat, size=1536):
    scene = bpy.context.scene
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 1
    scene.cycles.use_denoising = False
    scene.render.bake.use_selected_to_active = False
    scene.render.bake.margin = 12
    scene.render.bake.use_clear = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')

    def new_target(name, noncolor=False):
        img = bpy.data.images.new(name, width=size, height=size, alpha=True)
        img.colorspace_settings.name = 'Non-Color' if noncolor else 'sRGB'
        node = nt.nodes.new('ShaderNodeTexImage')
        node.image = img
        node.select = True
        nt.nodes.active = node
        return img, node

    base_img, base_node = new_target('Cat_Fur_BaseColor')
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'})
    normal_img, normal_node = new_target('Cat_Fur_Normal', True)
    bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT')
    rough_img, rough_node = new_target('Cat_Fur_Roughness', True)
    bpy.ops.object.bake(type='ROUGHNESS')

    # Replace the procedural graph with compact glTF-safe PBR image nodes.
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    tex_base = nt.nodes.new('ShaderNodeTexImage'); tex_base.image = base_img
    tex_normal = nt.nodes.new('ShaderNodeTexImage'); tex_normal.image = normal_img
    tex_rough = nt.nodes.new('ShaderNodeTexImage'); tex_rough.image = rough_img
    nt.links.new(tex_base.outputs['Color'], bsdf.inputs['Base Color'])
    normal_map = nt.nodes.new('ShaderNodeNormalMap')
    normal_map.inputs['Strength'].default_value = 0.8
    nt.links.new(tex_normal.outputs['Color'], normal_map.inputs['Color'])
    nt.links.new(normal_map.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(tex_rough.outputs['Color'], bsdf.inputs['Roughness'])
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['IOR'].default_value = 1.45
    bsdf.inputs['Specular IOR Level'].default_value = 0.32
    bsdf.inputs['Sheen Weight'].default_value = 0.25
    bsdf.inputs['Sheen Roughness'].default_value = 0.70
    for img in (base_img, normal_img, rough_img):
        img.pack()
    return base_img, normal_img, rough_img


def add_surface_hairs(body, arm, count=4600):
    mesh = body.data
    mesh.calc_loop_triangles()
    polys = list(mesh.polygons)
    areas = [max(1e-9, p.area) for p in polys]
    total = sum(areas)
    cumulative = []
    acc = 0.0
    for a in areas:
        acc += a
        cumulative.append(acc)

    group_names = [vg.name for vg in body.vertex_groups]
    group_index = {name: i for i, name in enumerate(group_names)}
    bone_names = [b.name for b in arm.data.bones]
    valid_groups = [n for n in bone_names if n in group_index]

    orange = make_principled('GuardHair_Orange', (0.62, 0.23, 0.035), 0.84)
    white = make_principled('GuardHair_White', (0.82, 0.79, 0.71), 0.86)
    for hm in (orange, white):
        hm.node_tree.nodes['Principled BSDF'].inputs['Sheen Weight'].default_value = 0.35

    verts, faces, mat_ids, hair_weights = [], [], [], []
    for _ in range(count):
        r = random.random() * total
        lo, hi = 0, len(cumulative) - 1
        while lo < hi:
            mid = (lo + hi) // 2
            if cumulative[mid] < r:
                lo = mid + 1
            else:
                hi = mid
        poly = polys[lo]
        ids = list(poly.vertices)
        r1, r2 = random.random(), random.random()
        if r1 + r2 > 1.0:
            r1, r2 = 1.0 - r1, 1.0 - r2
        wts = [1.0 - r1 - r2, r1, r2]
        root = Vector((0, 0, 0))
        normal = Vector((0, 0, 0))
        weights = {}
        for vi, bw in zip(ids, wts):
            v = mesh.vertices[vi]
            root += v.co * bw
            normal += v.normal * bw
            for g in v.groups:
                if 0 <= g.group < len(group_names):
                    name = group_names[g.group]
                    weights[name] = weights.get(name, 0.0) + g.weight * bw
        normal.normalize()
        root += normal * random.uniform(0.00015, 0.00045)
        comb = Vector((random.uniform(-0.10, 0.10), 0.55, -0.28))
        direction = (normal * 0.72 + comb).normalized()
        length = random.uniform(0.0014, 0.0034)
        radius = random.uniform(0.000055, 0.00010)
        u = direction.cross(Vector((1, 0, 0)))
        if u.length < 0.01:
            u = direction.cross(Vector((0, 1, 0)))
        u.normalize()
        v = direction.cross(u).normalized()
        base_index = len(verts)
        for k in range(3):
            a = 2.0 * math.pi * k / 3.0
            verts.append(root + (u * math.cos(a) + v * math.sin(a)) * radius)
        verts.append(root + direction * length)
        faces.extend([(base_index, base_index + 1, base_index + 3), (base_index + 1, base_index + 2, base_index + 3), (base_index + 2, base_index, base_index + 3)])
        mi = 1 if white_mask(root) > 0.48 else 0
        mat_ids.extend([mi, mi, mi])
        sw = sum(weights.values())
        if sw > 0:
            weights = {k: v / sw for k, v in weights.items() if k in valid_groups}
        else:
            weights = {'Hips': 1.0}
        hair_weights.extend([weights, weights, weights, weights])

    hair_mesh = bpy.data.meshes.new('GuardHairMesh')
    hair_mesh.from_pydata(verts, [], faces)
    hair_mesh.update()
    hair_obj = bpy.data.objects.new('GuardHair', hair_mesh)
    bpy.context.collection.objects.link(hair_obj)
    hair_obj.data.materials.append(orange)
    hair_obj.data.materials.append(white)
    for p, mi in zip(hair_mesh.polygons, mat_ids):
        p.material_index = mi
    hair_obj.parent = arm
    hair_obj.matrix_parent_inverse.identity()
    vgs = {name: hair_obj.vertex_groups.new(name=name) for name in valid_groups}
    for i, weights in enumerate(hair_weights):
        for name, weight in weights.items():
            vgs[name].add([i], weight, 'REPLACE')
    mod = hair_obj.modifiers.new(name='CatRig', type='ARMATURE')
    mod.object = arm
    set_smooth(hair_obj)
    return hair_obj


def reset_pose(arm):
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.scale = (1, 1, 1)


def assign_action(arm, action):
    if arm.animation_data is None:
        arm.animation_data_create()
    arm.animation_data.action = action
    if len(action.slots):
        arm.animation_data.action_slot = action.slots[0]


def key_all(arm, frame):
    bpy.context.scene.frame_set(frame)
    for pb in arm.pose.bones:
        pb.keyframe_insert(data_path='location', frame=frame, group=pb.name)
        pb.keyframe_insert(data_path='rotation_quaternion', frame=frame, group=pb.name)
        pb.keyframe_insert(data_path='scale', frame=frame, group=pb.name)


def rotate_bone(pb, axis, angle):
    pb.rotation_quaternion = pb.rotation_quaternion @ Quaternion(Vector(axis), angle)


def make_custom_actions(arm):
    scene = bpy.context.scene
    originals = {a.name: a for a in bpy.data.actions}

    # Groom: seated, one forepaw lifted, repeated nibble/lick head dips.
    groom = originals['sit'].copy()
    groom.name = 'groom'
    groom.use_fake_user = True
    assign_action(arm, groom)
    scene.frame_set(61); key_all(arm, 61)
    scene.frame_set(97); key_all(arm, 97)
    for f, dip, paw, jaw in ((1, 0.30, 0.75, 0.10), (13, 0.52, 1.05, 0.24), (25, 0.34, 0.90, 0.12), (37, 0.55, 1.10, 0.26), (49, 0.32, 0.82, 0.10), (61, 0.50, 1.02, 0.23), (73, 0.35, 0.88, 0.12), (85, 0.52, 1.08, 0.25), (97, 0.30, 0.75, 0.10)):
        scene.frame_set(f)
        rotate_bone(arm.pose.bones['Neck'], (1, 0, 0), dip)
        rotate_bone(arm.pose.bones['Head'], (1, 0, 0), dip * 0.55)
        rotate_bone(arm.pose.bones['FrontUpperLeg_L'], (1, 0, 0), -paw)
        rotate_bone(arm.pose.bones['FrontLowerLeg_L'], (1, 0, 0), paw * 1.35)
        rotate_bone(arm.pose.bones['Jaw'], (1, 0, 0), jaw)
        rotate_bone(arm.pose.bones['Head'], (0, 0, 1), 0.10)
        key_all(arm, f)

    # Pet: lean into a hand, slow cheek rub, closed lids and relaxed tail.
    pet = originals['idle_alt'].copy()
    pet.name = 'pet'
    pet.use_fake_user = True
    assign_action(arm, pet)
    scene.frame_set(73); key_all(arm, 73)
    scene.frame_set(109); key_all(arm, 109)
    for f, lean, tilt, rub, tail in ((1, 0.00, 0.00, 0.0, 0.0), (19, 0.10, -0.16, 0.06, 0.18), (37, 0.16, -0.24, -0.05, 0.28), (55, 0.12, -0.12, 0.05, 0.16), (73, 0.17, -0.22, -0.04, 0.26), (91, 0.10, -0.10, 0.04, 0.14), (109, 0.00, 0.00, 0.0, 0.0)):
        scene.frame_set(f)
        rotate_bone(arm.pose.bones['Spine'], (0, 0, 1), lean)
        rotate_bone(arm.pose.bones['Neck'], (0, 0, 1), tilt)
        rotate_bone(arm.pose.bones['Head'], (1, 0, 0), rub)
        arm.pose.bones['Head'].location.x += 0.008 * abs(rub)
        rotate_bone(arm.pose.bones['Tail_1'], (0, 1, 0), tail)
        rotate_bone(arm.pose.bones['Tail_2'], (0, 1, 0), tail * 0.7)
        arm.pose.bones['Lids'].location.y += 0.035
        key_all(arm, f)

    # Play: crouch, gather, spring, land and reset.
    play = originals['idle'].copy()
    play.name = 'play'
    play.use_fake_user = True
    assign_action(arm, play)
    scene.frame_set(61); key_all(arm, 61)
    scene.frame_set(85); key_all(arm, 85)
    poses = [
        (1, 0.00, 0.00, 0.00, 0.00),
        (13, -0.055, 0.16, 0.34, 0.20),
        (25, -0.070, 0.24, 0.52, 0.30),
        (34, 0.065, -0.18, -0.42, -0.30),
        (43, 0.045, -0.10, -0.28, -0.20),
        (55, -0.045, 0.18, 0.38, 0.22),
        (67, -0.060, 0.22, 0.46, 0.28),
        (76, 0.035, -0.12, -0.24, -0.16),
        (85, 0.00, 0.00, 0.00, 0.00),
    ]
    for f, dz, spine, front, back in poses:
        scene.frame_set(f)
        arm.pose.bones['Hips'].location.z += dz
        rotate_bone(arm.pose.bones['Spine'], (1, 0, 0), spine)
        for name in ('FrontUpperLeg_L', 'FrontUpperLeg_R'):
            rotate_bone(arm.pose.bones[name], (1, 0, 0), front)
        for name in ('FrontLowerLeg_L', 'FrontLowerLeg_R'):
            rotate_bone(arm.pose.bones[name], (1, 0, 0), -front * 0.8)
        for name in ('BackUpperLeg_L', 'BackUpperLeg_R'):
            rotate_bone(arm.pose.bones[name], (1, 0, 0), back)
        for name in ('BackLowerLeg_L', 'BackLowerLeg_R'):
            rotate_bone(arm.pose.bones[name], (1, 0, 0), -back * 0.8)
        rotate_bone(arm.pose.bones['Head'], (1, 0, 0), -spine * 0.45)
        rotate_bone(arm.pose.bones['Tail_1'], (0, 1, 0), -spine * 1.2)
        key_all(arm, f)


def add_studio_and_render(scene, path):
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.view_settings.exposure = -0.65
    scene.render.resolution_x = 1000
    scene.render.resolution_y = 1000
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.film_transparent = False
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs[0].default_value = (0.035, 0.042, 0.052, 1)
    scene.world.node_tree.nodes['Background'].inputs[1].default_value = 0.35

    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -0.001))
    ground = bpy.context.object
    ground.name = 'StudioGround'
    gm = make_principled('StudioGroundMat', (0.075, 0.085, 0.10), 0.86)
    ground.data.materials.append(gm)

    target = Vector((0, -0.015, 0.24))
    bpy.ops.object.camera_add(location=(0.92, -1.30, 0.58))
    cam = bpy.context.object
    cam.name = 'PreviewCamera'
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = 62
    scene.camera = cam

    for name, loc, energy, size in (
        ('Key', (1.1, -1.4, 1.45), 52, 1.5),
        ('Fill', (-1.2, -0.7, 0.95), 22, 1.8),
        ('Rim', (0.3, 1.25, 1.15), 38, 1.2),
    ):
        bpy.ops.object.light_add(type='AREA', location=loc)
        lamp = bpy.context.object
        lamp.name = name
        lamp.data.energy = energy
        lamp.data.shape = 'DISK'
        lamp.data.size = size
        lamp.rotation_euler = (target - lamp.location).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def validate_glb(path):
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=path)
    scene = bpy.context.scene
    scene.render.fps = 30
    meshes = [o for o in scene.objects if o.type == 'MESH' and not any(c.hide_render for c in o.users_collection)]
    arms = [o for o in scene.objects if o.type == 'ARMATURE' and not any(c.hide_render for c in o.users_collection)]
    visible_objects = [o for o in scene.objects if not any(c.hide_render for c in o.users_collection)]
    tris = 0
    verts = 0
    bbox_min = Vector((1e9, 1e9, 1e9))
    bbox_max = Vector((-1e9, -1e9, -1e9))
    for o in meshes:
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)
        verts += len(o.data.vertices)
        for v in o.data.vertices:
            p = o.matrix_world @ v.co
            for i in range(3):
                bbox_min[i] = min(bbox_min[i], p[i])
                bbox_max[i] = max(bbox_max[i], p[i])
    actions = []
    for a in bpy.data.actions:
        actions.append({'name': a.name, 'frames': [round(a.frame_range[0], 3), round(a.frame_range[1], 3)]})
    images = []
    for img in bpy.data.images:
        if img.name not in ('Render Result', 'Viewer Node'):
            images.append({'name': img.name, 'size': list(img.size), 'packed': bool(img.packed_file)})
    mats = []
    for m in bpy.data.materials:
        texs = []
        if m.use_nodes:
            for n in m.node_tree.nodes:
                if n.type == 'TEX_IMAGE' and n.image:
                    texs.append(n.image.name)
        mats.append({'name': m.name, 'textures': texs})
    report = {
        'file': path,
        'bytes': os.path.getsize(path),
        'objects': len(visible_objects),
        'object_names': [{'name': o.name, 'type': o.type} for o in visible_objects],
        'armatures': len(arms),
        'bones': len(arms[0].data.bones) if arms else 0,
        'bone_names': [b.name for b in arms[0].data.bones] if arms else [],
        'meshes': len(meshes),
        'vertices': verts,
        'triangles': tris,
        'bounds_min': [round(v, 5) for v in bbox_min],
        'bounds_max': [round(v, 5) for v in bbox_max],
        'dimensions': [round(bbox_max[i] - bbox_min[i], 5) for i in range(3)],
        'actions': actions,
        'materials': mats,
        'images': images,
    }
    print('CAT_VALIDATION_JSON=' + json.dumps(report, ensure_ascii=False))
    return report


def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    clear_scene()
    bpy.ops.import_scene.fbx(filepath=SRC)
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.frame_start = 1
    scene.frame_end = 120

    for name in ('cat_LOD1',):
        obj = bpy.data.objects.get(name)
        if obj:
            bpy.data.objects.remove(obj, do_unlink=True)

    # Normalize action names and retain the twelve approved CC0 clips.
    for action in list(bpy.data.actions):
        if action.name.startswith('cat|'):
            action.name = action.name.split('|', 1)[1]
        action.use_fake_user = True

    arm = bpy.data.objects['cat']
    body = bpy.data.objects['cat_LOD0']
    body.name = 'Cat_Body'
    body.data.name = 'Cat_Body_Mesh'
    arm.name = 'Cat_Rig'
    reset_pose(arm)
    if arm.animation_data:
        arm.animation_data.action = None

    # Morph both skin and rest skeleton with the same anatomical proportion map.
    for v in body.data.vertices:
        v.co = morph_point(v.co)
    body.data.update()
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for eb in arm.data.edit_bones:
        eb.head = morph_point(eb.head)
        eb.tail = morph_point(eb.tail)
    bpy.ops.object.mode_set(mode='OBJECT')

    # Soft orange/white region mask used by the procedural bake.
    attr = body.data.color_attributes.new(name='FurWhite', type='BYTE_COLOR', domain='POINT')
    for i, v in enumerate(body.data.vertices):
        w = white_mask(v.co)
        attr.data[i].color = (w, w, w, 1.0)

    set_smooth(body)
    fur_mat = create_fur_material(body)
    bake_maps(body, fur_mat, size=1536)

    # Fine guard hairs add a short-hair silhouette without particle dependencies.
    add_surface_hairs(body, arm, count=3400)

    # Two subdivision levels; remove/re-add rig so baking and hair roots stay stable.
    rig_mod = body.modifiers.get('cat') or body.modifiers.get('CatRig')
    if rig_mod:
        body.modifiers.remove(rig_mod)
    sub = body.modifiers.new(name='SubdivisionSurface', type='SUBSURF')
    sub.levels = 2
    sub.render_levels = 2
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.modifier_apply(modifier=sub.name)
    set_smooth(body)
    body_rig = body.modifiers.new(name='CatRig', type='ARMATURE')
    body_rig.object = arm
    body_rig.use_vertex_groups = True

    add_face_details(arm, body)
    make_custom_actions(arm)

    # Normalize the whole rig to a real domestic-cat size: ~0.57 m nose-to-rump,
    # ~0.28 m shoulder height, with ears reaching roughly 0.38 m.  Apply the
    # scale to geometry and bone rest positions (glTF normalizes object scale).
    reset_pose(arm)
    if arm.animation_data:
        arm.animation_data.action = None
    bpy.ops.object.select_all(action='DESELECT')
    for obj in bpy.data.objects:
        if obj.type in ('MESH', 'ARMATURE'):
            obj.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.context.scene.cursor.location = (0.0, 0.0, 0.0)
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR', center='MEDIAN')
    bpy.ops.transform.resize(value=(0.76, 0.84, 0.66))
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    axis_scale = (0.76, 0.84, 0.66)
    for action in bpy.data.actions:
        for fc in action.fcurves:
            if fc.data_path.endswith('location'):
                s = axis_scale[fc.array_index]
                for kp in fc.keyframe_points:
                    kp.co.y *= s
                    kp.handle_left.y *= s
                    kp.handle_right.y *= s

    # Ground the rest pose precisely after all geometry is present.
    bpy.context.view_layer.update()
    min_z = 1e9
    for obj in bpy.data.objects:
        if obj.type == 'MESH' and obj.name == 'Cat_Body':
            for c in obj.bound_box:
                min_z = min(min_z, (obj.matrix_world @ Vector(c)).z)
    arm.location.z += 0.001 - min_z
    bpy.context.view_layer.update()

    # Export only the cat rig, skin, guard hair and face details.
    bpy.ops.object.select_all(action='DESELECT')
    for obj in bpy.data.objects:
        if obj.type in ('MESH', 'ARMATURE'):
            obj.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_animations=True,
        export_animation_mode='ACTIONS',
        export_frame_range=False,
        export_force_sampling=True,
        export_optimize_animation_size=False,
        export_extras=True,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
    )

    # Mandatory background re-import validation and preview from the actual GLB.
    report = validate_glb(OUT)
    if arms := [o for o in bpy.data.objects if o.type == 'ARMATURE']:
        idle = bpy.data.actions.get('idle')
        if idle:
            assign_action(arms[0], idle)
            bpy.context.scene.frame_set(18)
    add_studio_and_render(bpy.context.scene, PREVIEW)
    print('CAT_BUILD_DONE', OUT, os.path.getsize(OUT), PREVIEW)


if __name__ == '__main__':
    main()
