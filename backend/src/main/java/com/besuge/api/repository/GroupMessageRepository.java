package com.besuge.api.repository;

import com.besuge.api.model.GroupMessageEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface GroupMessageRepository extends JpaRepository<GroupMessageEntity, Long> {
    List<GroupMessageEntity> findByGroupIdOrderByCreatedAtAsc(Long groupId);
}
