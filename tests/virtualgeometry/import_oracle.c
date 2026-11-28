/* CPU-only native import oracle. No context, Vulkan objects, shader compiler or renderer. */
#include "scene/scene_internal.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(int argc,char**argv){
 if(argc!=4){fprintf(stderr,"usage: import_oracle asset-directory gltf-name output.sgvi\n");return 2;}
 sg_scene*scene=calloc(1,sizeof(*scene));if(!scene)return 1;snprintf(scene->base_dir,sizeof(scene->base_dir),"%s",argv[1]);
 cJSON*desc=cJSON_CreateObject();cJSON_AddStringToObject(desc,"gltf",argv[2]);scene_mesh mesh={0};
 sg_result result=scene_mesh_build(scene,desc,&mesh);cJSON_Delete(desc);if(result){fprintf(stderr,"native import: %s\n",sg_last_error());free(scene);return 1;}
 FILE*f=fopen(argv[3],"wb");if(!f)return 1;uint32_t header[8]={0x49475653,1,mesh.vertex_count,mesh.index_count,mesh.submesh_count};
 bool ok=fwrite(header,sizeof(header),1,f)==1&&fwrite(mesh.vertices,32,mesh.vertex_count,f)==mesh.vertex_count&&fwrite(mesh.indices,4,mesh.index_count,f)==mesh.index_count;
 for(uint32_t i=0;i<mesh.submesh_count;i++){uint32_t slot[4]={mesh.submeshes[i].first_index,mesh.submeshes[i].index_count,(uint32_t)mesh.submeshes[i].asset_material,i};ok=fwrite(slot,sizeof(slot),1,f)==1&&ok;}
 ok=fclose(f)==0&&ok;printf("native CPU import vertices=%u triangles=%u submeshes=%u\n",mesh.vertex_count,mesh.index_count/3,mesh.submesh_count);scene_mesh_free_data(&mesh);free(scene);return ok?0:1;
}
